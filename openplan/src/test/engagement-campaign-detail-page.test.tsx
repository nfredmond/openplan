import type { SurveyComparisonVersion } from "@/lib/engagement/survey-comparison";
import { historical } from "./fixtures/engagement/legacy-synthesis";
import { cleanup, render, screen, within } from "@testing-library/react";
import { todayIn } from "@/lib/time/workspace-calendar";
import { Children, isValidElement, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { pagingFake } from "./helpers/paging-fake";

import { PORTAL_LOCALES } from "@/lib/engagement/portal-i18n/locales";

const createClientMock = vi.fn();

/**
 * A logical clock for the page's reads. While it is on, every read through a
 * wrapped client answers one timer tick after it was asked, and notes how many
 * earlier answers it had to wait for. `deepest` is then the longest chain of
 * reads that each waited for the one before, whatever the machine's speed.
 */
const readClock = vi.hoisted(() => {
  const clock = {
    on: false,
    now: 0,
    deepest: 0,
    serviceRoleClients: 0,
    reset() {
      clock.on = false;
      clock.now = 0;
      clock.deepest = 0;
      clock.serviceRoleClients = 0;
    },
    read<T>(start: () => PromiseLike<T>): Promise<T> {
      const depth = clock.now + 1;
      clock.deepest = Math.max(clock.deepest, depth);
      return new Promise<T>((resolve, reject) => {
        Promise.resolve(start()).then(
          (value) =>
            setTimeout(() => {
              // Set just before the answer, so whatever the caller reads next is one deeper.
              clock.now = depth;
              resolve(value);
            }, 0),
          reject
        );
      });
    },
    wrap<T extends object>(target: T): T {
      if (!clock.on) return target;
      return new Proxy(target, {
        get(object, property) {
          const value = Reflect.get(object, property) as unknown;
          if (typeof value !== "function") return value;
          if (property === "then") {
            return (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
              clock
                .read(() => new Promise((settle, fail) => value.call(object, settle, fail)))
                .then(resolve, reject);
          }
          return (...args: unknown[]) => {
            const result = value.apply(object, args) as unknown;
            if (result instanceof Promise) return clock.read(() => result);
            return result !== null && typeof result === "object" ? clock.wrap(result) : result;
          };
        },
      });
    },
  };
  return clock;
});
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});

const routerRefreshMock = vi.fn();

/** What the count of survey responses waiting for review answers. Nothing waits unless a test says so. */
const surveyWaitingStandIn = vi.hoisted(() => ({
  value: { data: null, count: 0, error: null } as { data: null; count: number | null; error: { message: string } | null },
}));

const authGetUserMock = vi.fn();

const campaignMaybeSingleMock = vi.fn();
const campaignEqMock = vi.fn(() => ({ maybeSingle: campaignMaybeSingleMock }));

/**
 * The campaign's recorded content language, read SEPARATELY from the campaign
 * row it lives on.
 *
 * The split is deliberate in the loader — `default_content_locale` arrives with
 * 20260729000004, and folding it into the main campaign select would 404 the
 * whole console in the window before that migration is applied — so the double
 * has to model it as a separate read, keyed on the projection, or the page tests
 * cannot reach the state every unmigrated deployment is actually in.
 */
let sourceLocaleResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };

/**
 * The campaign's own place-of-record, read by `loadPortalPlaceCandidates` for
 * the publish flow's campaign-area advisory. Keyed on the projection (the
 * place scope columns include `place_source`) so the main campaign read keeps
 * its own mock sequencing, and configurable per test so the advisory's three
 * states — set, unset, unreadable — are all reachable.
 */
let campaignPlaceResult: { data: Record<string, unknown> | null; error: { message: string } | null } = {
  data: null,
  error: null,
};

const campaignSelectMock = vi.fn((columns?: string) => {
  if (columns === "default_content_locale") {
    return { eq: () => ({ maybeSingle: async () => sourceLocaleResult }) };
  }
  if (columns?.includes("place_source")) {
    return { eq: () => ({ maybeSingle: async () => campaignPlaceResult }) };
  }
  return { eq: campaignEqMock };
});

const projectMaybeSingleMock = vi.fn();
const projectOrderMock = vi.fn();
/**
 * The linked project's place-of-record, a second framing candidate the portal
 * place loader reads, and the area the publish checklist offers to copy onto
 * the campaign. Unset by default; configurable per test.
 */
let projectPlaceResult: { data: Record<string, unknown> | null; error: { message: string } | null } = {
  data: null,
  error: null,
};
/** The workspace home geography row and the workspace calendar row. Unset by default. */
let workspaceHomeRow: Record<string, unknown> | null = null;
let workspaceCalendarRow: { time_zone: string | null; home_country_code: string | null } | null = null;
const projectSelectMock = vi.fn((columns?: string) => {
  if (columns?.includes("place_source")) {
    return { eq: () => ({ maybeSingle: async () => projectPlaceResult }) };
  }
  return {
    eq: (column: string) => {
      if (column === "id") {
        return { maybeSingle: projectMaybeSingleMock };
      }

      if (column === "workspace_id") {
        return { order: projectOrderMock };
      }

      throw new Error(`Unexpected projects eq column: ${column}`);
    },
  };
});

const categoriesOrderCreatedMock = vi.fn();
const categoriesPaging = pagingFake(() => categoriesOrderCreatedMock());
const categoriesOrderSortMock = vi.fn(() => categoriesPaging.chain);
const categoriesEqMock = vi.fn(() => ({ order: categoriesOrderSortMock }));
const categoriesSelectMock = vi.fn(() => ({ eq: categoriesEqMock }));

const itemsOrderMock = vi.fn();
const itemsPaging = pagingFake(() => itemsOrderMock());
const itemsEqMock = vi.fn(() => itemsPaging.chain);
const itemsSelectMock = vi.fn(() => ({ eq: itemsEqMock }));

const reportsOrderMock = vi.fn();
const reportsEqMock = vi.fn(() => ({ order: reportsOrderMock }));
const reportsInMock = vi.fn(() => ({ eq: reportsEqMock }));
const reportsSelectMock = vi.fn(() => ({ eq: reportsEqMock, in: reportsInMock }));
let coverageRows: Array<{ project_id: string; projects: { id: string; name: string } }> = [];
let coverageError: { message: string } | null = null;

const reportSectionsInMock = vi.fn();
const reportSectionsSelectMock = vi.fn(() => ({ in: reportSectionsInMock }));

// The RTP cycle (and chapter) the campaign is attached to — read only when the
// campaign row records an attachment, so the default fixtures (unattached)
// never touch these.
const rtpCycleMaybeSingleMock = vi.fn(
  async (): Promise<{
    data: { id: string; title: string; status: string } | null;
    error: { message: string } | null;
  }> => ({ data: null, error: null })
);
const rtpChapterMaybeSingleMock = vi.fn(
  async (): Promise<{
    data: { id: string; title: string } | null;
    error: { message: string } | null;
  }> => ({ data: null, error: null })
);

const reportArtifactsInMock = vi.fn();
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

// The membership row `loadCampaignAccess` reads to decide whether this member
// may change the campaign's map layers. RLS proves the user is IN the
// workspace; only this proves what they are allowed to do there.
const membershipMaybeSingleMock = vi.fn();

/**
 * The campaign's GIS context layers, read twice by the page: once as summaries
 * for the management panel, once — filtered on `visible_to_participants` — as
 * the published geometry the moderators' review map draws. One chainable serves
 * both, and answers according to the filters it was actually given, so a query
 * that forgot the publication filter would be visible here as unpublished
 * geometry arriving at a surface that must not have it.
 */
let contextLayerRows: Array<Record<string, unknown>> = [];
let contextLayerReadError: { message: string } | null = null;

function contextLayerChain(): Record<string, unknown> {
  const filters: Array<[string, unknown]> = [];
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    },
    order: () => chain,
    then: (resolve: (value: { data: unknown[]; error: { message: string } | null }) => unknown) => {
      if (contextLayerReadError) return resolve({ data: [], error: contextLayerReadError });
      const publishedOnly = filters.some(([column, value]) => column === "visible_to_participants" && value === true);
      const rows = publishedOnly
        ? contextLayerRows.filter((row) => row.visible_to_participants === true)
        : contextLayerRows;
      return resolve({ data: rows, error: null });
    },
  };
  return chain;
}

function contextLayerRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "layer-1",
    campaign_id: "50000000-0000-4000-8000-000000000001",
    workspace_id: "50000000-0000-4000-8000-000000000002",
    name: "Proposed alignment",
    description: "Centreline as designed at 30% plans",
    source_format: "geojson",
    source_filename: "alignment.geojson",
    source_byte_size: 2048,
    srs_authority: "EPSG",
    srs_code: "4326",
    srs_name: "WGS 84",
    srs_basis: "geojson_rfc7946_default",
    geometry_kinds: ["LineString"],
    feature_count: 1,
    source_feature_count: 1,
    dropped_feature_count: 0,
    truncated: false,
    bbox: [-121.1, 39.2, -121, 39.3],
    display_color: "#38bdf8",
    sort_order: 0,
    visible_to_participants: true,
    created_at: "2026-07-29T00:00:00.000Z",
    updated_at: "2026-07-29T00:00:00.000Z",
    features: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: [[-121.1, 39.2], [-121, 39.3]] },
        },
      ],
    },
    ...overrides,
  };
}

/**
 * The campaign's per-locale operator translations, and whether that read works.
 *
 * `null` rows with an error is the state a deployment is genuinely in before
 * 20260729000004 is applied, so it is modelled rather than assumed away: the
 * console has to say "unknown", never "translated into nothing".
 */
let translationRows: Array<Record<string, unknown>> = [];
let translationReadError: { message: string } | null = null;

/**
 * A failure of the read that lists what a participant reads — as opposed to the
 * read of what has been translated. Separate, because they license different
 * sentences: one makes coverage unknown, the other makes it UNMEASURABLE,
 * because the list it would be measured against is short.
 */
let closeLoopReadError: { message: string } | null = null;
const snapshotRpcMock = vi.fn(async (name: string, args: { p_campaign: string; p_published_only: boolean }) => {
        if (name === "read_engagement_translation_snapshot") {
          const error = translationReadError ?? surveyQuestionsReadError ?? sourceLocaleResult.error ?? closeLoopReadError;
          return { data: { schema: 1, campaignId: args.p_campaign,
            campaign: { id: args.p_campaign, title: "Downtown listening campaign", summary: "Collect downtown safety feedback.", public_description: null,
              default_content_locale: (sourceLocaleResult.data as { default_content_locale?: string } | null)?.default_content_locale ?? null },
            categories: [{ id: "50000000-0000-4000-8000-000000000004", campaign_id: args.p_campaign, label: "Safety", description: "Safety comments" }],
            questions: [], options: [], responses: [],
            translations: translationRows.map((row, index) => ({ id: `50000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
              workspace_id: "50000000-0000-4000-8000-000000000002", campaign_id: args.p_campaign, created_by: "50000000-0000-4000-8000-000000000003",
              updated_at: "2026-09-13T00:00:00Z", revision: 1, ...row })),
            counts: { categories: 1, questions: 0, options: 0, responses: 0, translations: translationRows.length } },
            error: error ? { ...error, code: /does not exist|schema cache/.test(error.message) ? "PGRST202" : "XX000" } : null };
        }
        if (name === "read_engagement_response_snapshot") return {
          data: { campaignId: args.p_campaign, publishedOnly: args.p_published_only, count: 0, entries: [] }, error: closeLoopReadError,
        };
        return { data: [], error: null };
      });
/**
 * The page pages its set-returning RPCs (nearby crashes, near-duplicate pairs),
 * so an RPC result must answer `.order` and `.range` as well as `await`. A range
 * answers its slice, at most 1,000 rows, as PostgREST does.
 */
function pageableRpc(result: Promise<{ data: unknown; error: unknown }>) {
  const chain = {
    order: () => chain,
    range: (from: number, toInclusive: number) =>
      result.then((read) =>
        Array.isArray(read.data)
          ? { ...read, data: read.data.slice(from, from + Math.min(toInclusive - from + 1, 1000)) }
          : read
      ),
    then: <T,>(resolve: (value: { data: unknown; error: unknown }) => T, reject?: (reason: unknown) => unknown) =>
      result.then(resolve, reject),
  };
  return chain;
}
let surveyQuestionsReadError: { message: string } | null = null;
let surveyBuilderReadError: { message: string } | null = null;

/**
 * A chainable tolerant of ANY number of `.eq()` / `.order()` calls.
 *
 * Needed because three of these tables are now read by two loaders with
 * different filter counts: `loadSurveyBuilderDefinition` reads every question,
 * while the translation inventory reads only the ACTIVE ones (and only PUBLISHED
 * close-loop entries), because an archived question is not part of what a
 * participant reads and so is not part of what "translated" measures. A chain
 * hard-coded to one `.eq()` would make the second loader a TypeError.
 */
function flexibleChain(result: () => { data: unknown[]; error: { message: string } | null }) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit", "in"]) chain[method] = () => chain;
  chain.then = (resolve: (value: { data: unknown[]; error: { message: string } | null }) => unknown) =>
    resolve(result());
  // The paged loaders terminate on `.range` instead of awaiting the chain, and
  // it SLICES: a range that returned the whole fixture would model a server
  // with no row cap, which is the one server on which a truncating read cannot
  // be seen.
  chain.range = async (from: number, toInclusive: number) => {
    const current = result();
    if (current.error) return { data: null, error: current.error };
    return { data: (current.data ?? []).slice(from, toInclusive + 1), error: null };
  };
  return chain;
}

const fromMock = vi.fn((table: string) => {
  if (table === "engagement_campaign_projects") {
    return { select: (columns: string) => {
      expect(columns).toBe("project_id, projects!inner(id, name)");
      const chain = {
        eq: () => chain,
        order: () => chain,
        range: async (from: number, to: number) => ({ data: coverageError ? null : coverageRows.slice(from, to + 1), error: coverageError }),
      };
      return chain;
    } };
  }
  if (table === "workspace_members") {
    return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: membershipMaybeSingleMock }) }) }) };
  }
  if (table === "engagement_context_layers") {
    return { select: () => contextLayerChain() };
  }
  if (table === "engagement_campaigns") {
    return { select: campaignSelectMock };
  }
  if (table === "projects") {
    return { select: projectSelectMock };
  }
  if (table === "engagement_categories") {
    return { select: categoriesSelectMock };
  }
  if (table === "engagement_items") {
    return { select: itemsSelectMock };
  }
  if (table === "reports") {
    return { select: reportsSelectMock };
  }
  if (table === "report_sections") {
    return { select: reportSectionsSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: reportArtifactsSelectMock };
  }
  if (table === "rtp_cycles") {
    return { select: () => ({ eq: () => ({ maybeSingle: rtpCycleMaybeSingleMock }) }) };
  }
  if (table === "rtp_cycle_chapters") {
    return { select: () => ({ eq: () => ({ maybeSingle: rtpChapterMaybeSingleMock }) }) };
  }
  // Survey definition tables — read by `loadSurveyBuilderDefinition` (all
  // questions) and by the translation inventory (active questions only).
  if (table === "engagement_survey_questions") {
    return {
      // Keyed on the PROJECTION so a test can fail the translation inventory's
      // read on its own. The survey builder reads the same table with a wider
      // projection, and failing both at once would be testing two things and
      // proving neither.
      select: (columns?: string) =>
        flexibleChain(() => ({
          data: [],
          error: columns === "id, prompt, help_text" ? surveyQuestionsReadError : surveyBuilderReadError,
        })),
    };
  }
  if (table === "engagement_survey_question_options") {
    return flexibleChain(() => ({ data: [], error: null }));
  }
  if (table === "engagement_content_translations") {
    return flexibleChain(() => ({
      data: translationReadError ? [] : translationRows,
      error: translationReadError,
    }));
  }
  // The workspace row, read twice: the home geography (the portal place
  // loader's third framing candidate) and the calendar (the zone staff
  // sentences name dates in). Both unset unless a test sets them.
  if (table === "workspaces") {
    return {
      select: (columns?: string) => ({
        eq: () => ({
          maybeSingle: async () =>
            columns === "time_zone, home_country_code"
              ? { data: workspaceCalendarRow, error: null }
              : columns?.includes("home_geography_source")
                ? { data: workspaceHomeRow, error: null }
                : { data: null, error: null },
        }),
      }),
    };
  }
  // Operator notifications (loadOperatorNotifications) — select → eq → order → limit.
  if (table === "engagement_notifications") {
    return { select: () => ({ eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) };
  }

  throw new Error(`Unexpected table: ${table}`);
});

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: (...args: unknown[]) => redirectMock(...args),
  // The context-layer panel is a client component that refreshes the route
  // after every write; without this the whole page fails to render.
  useRouter: () => ({ refresh: routerRefreshMock }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => {
  // Generic empty-result chainable for the service-role client (survey results
  // aggregation + photo signing). Every builder method returns itself; awaiting
  // yields { data: [], error: null }.
  const emptyChain = (table: string): Record<string, unknown> => {
    const chain: Record<string, unknown> = {};
    for (const method of ["eq", "in", "order", "limit", "not", "gte"]) chain[method] = () => chain;
    // A head count of the response sessions is the waiting count; every other read is empty.
    let waitingCount = false;
    chain.select = (_columns: string, options?: { head?: boolean }) => {
      waitingCount = table === "engagement_survey_response_sessions" && Boolean(options?.head);
      return chain;
    };
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.single = async () => ({ data: null, error: null });
    chain.then = (resolve: (v: unknown) => unknown) => resolve(waitingCount ? surveyWaitingStandIn.value : { data: [], error: null });
    // The survey aggregation pages now, so it terminates on `.range` rather
    // than awaiting the chain. Empty either way — an empty page is what tells
    // the loop the read is exhausted.
    chain.range = async () => ({ data: [], error: null });
    return chain;
  };
  return {
    createClient: (...args: unknown[]) => createClientMock(...args),
    createServiceRoleClient: () => {
      readClock.serviceRoleClients += 1;
      return readClock.wrap({
        from: (table: string) => emptyChain(table),
        storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) },
      });
    },
  };
});

// The real aggregation, watched: the page decides which saved definition is
// "the survey as asked today", and only the call's arguments show that it did.
const aggregateCampaignSurveySpy = vi.hoisted(() => vi.fn());
// Set by a test to stand in for the aggregation's answer. The service-role
// double answers every read with an empty page, so a failed survey read is a
// state only this can reach.
const loadSurveyComparisonMock = vi.hoisted(() => vi.fn());
const surveyResultsStandIn = vi.hoisted(() => ({
  value: null as null | { approvedResponseCount: number; questions: never[]; comparable: SurveyComparisonVersion[]; error: { message: string } | null },
}));
vi.mock("@/lib/engagement/survey-responses", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/engagement/survey-responses")>();
  return {
    ...actual,
    loadSurveyComparison: loadSurveyComparisonMock,
    aggregateCampaignSurvey: (...args: Parameters<typeof actual.aggregateCampaignSurvey>) => {
      aggregateCampaignSurveySpy(...args);
      return surveyResultsStandIn.value ? Promise.resolve(surveyResultsStandIn.value) : actual.aggregateCampaignSurvey(...args);
    },
  };
});

// The page fetches the translations panel's code when its group is opened
// (campaign-translations-panel-lazy.test.tsx). Here it is shown at once, so
// these tests read what the page hands it.
vi.mock("@/components/engagement/campaign-translations-panel-lazy", async () => ({
  CampaignTranslationsPanelLazy: (await import("@/components/engagement/campaign-translations-panel")).CampaignTranslationsPanel,
}));

vi.mock("@/components/engagement/engagement-campaign-controls", () => ({
  // The calendar is exposed so the participation inputs' zone wiring can be checked.
  EngagementCampaignControls: ({ calendar }: { calendar?: { timeZone: string; source: string } }) => (
    <div
      data-testid="engagement-campaign-controls"
      data-time-zone={calendar?.timeZone ?? ""}
      data-time-zone-source={calendar?.source ?? ""}
    />
  ),
}));

vi.mock("@/components/engagement/spatial-hotspot-tuner", () => ({
  // The intake trend's last day is exposed so the page's calendar wiring can be checked.
  SpatialHotspotTuner: ({ intake }: { intake: { buckets: Array<{ date: string }> } }) => (
    <div data-testid="spatial-hotspot-tuner" data-intake-last-day={intake.buckets.at(-1)?.date ?? ""} />
  ),
}));

vi.mock("@/components/engagement/engagement-review-files", () => ({
  EngagementReviewFiles: ({ calendar }: { calendar?: { timeZone: string; source: string } }) => (
    <div data-testid="engagement-review-files" data-time-zone={calendar?.timeZone ?? ""} />
  ),
}));

vi.mock("@/components/engagement/engagement-report-create-button", () => ({
  EngagementReportCreateButton: ({ existingReportGuidance, coveredProjects, surveyWaitingCount }: { surveyWaitingCount?: number | null; existingReportGuidance?: { recommendedReportTitle?: string } | null; coveredProjects?: Array<{ id: string; name: string }> }) => (
    <div data-testid="engagement-report-create-button" data-waiting={surveyWaitingCount}>
      {existingReportGuidance?.recommendedReportTitle ?? "no-guidance"}
      <span data-testid="report-targets">{JSON.stringify(coveredProjects)}</span>
    </div>
  ),
}));

vi.mock("@/components/engagement/engagement-category-creator", () => ({
  EngagementCategoryCreator: () => <div data-testid="engagement-category-creator" />,
}));

vi.mock("@/components/engagement/engagement-item-composer", () => ({
  EngagementItemComposer: () => <div data-testid="engagement-item-composer" />,
}));

vi.mock("@/components/engagement/engagement-item-registry", () => ({
  // What the browser receives is exposed, so a test can read exactly which fields crossed.
  EngagementItemRegistry: ({ items }: { items: Array<{ id: string }> }) => <div data-testid="engagement-item-registry" data-items={JSON.stringify(items)}>{items.map(item => item.id).join(",")}</div>,
}));

vi.mock("@/components/engagement/engagement-share-controls", () => ({
  // The zone is exposed so the page's calendar wiring can be checked.
  EngagementShareControls: ({ timeZone }: { timeZone?: string }) => (
    <div data-testid="engagement-share-controls" data-time-zone={timeZone ?? ""} />
  ),
}));

vi.mock("@/components/engagement/engagement-public-link-compact", () => ({
  EngagementPublicLinkCompact: ({ timeZone }: { timeZone?: string }) => (
    <div data-testid="engagement-public-link-compact" data-time-zone={timeZone ?? ""} />
  ),
}));

vi.mock("@/components/engagement/engagement-bulk-moderation", () => ({
  EngagementBulkModeration: ({ items }: { items: unknown[] }) => <div data-testid="engagement-bulk-moderation" data-items={JSON.stringify(items)} />,
}));

// This suite checks the server page's scope handoff; the actual client is tested in engagement-synthesis-source-panel.test.tsx.
vi.mock("@/components/engagement/engagement-synthesis-sources", () => ({
  EngagementSynthesisSources: (props: { userId: string; workspaceId: string; campaignId: string; categories: unknown[] }) => <div data-testid="synthesis-source-scope">{JSON.stringify(props)}</div>,
}));
vi.mock("@/components/engagement/engagement-synthesis-panel", () => ({
  EngagementSynthesisPanel: (props: unknown) => <div data-testid="engagement-synthesis-panel">{JSON.stringify(props)}</div>,
}));
vi.mock("@/components/engagement/representativeness-panel", () => ({
  RepresentativenessPanel: () => <div data-testid="representativeness-panel" />,
}));
vi.mock("@/components/engagement/ai-moderation-panel", () => ({
  AiModerationPanel: () => <div data-testid="ai-moderation-panel" />,
}));

/**
 * The review map stands in for itself, rendering the NAMES of the context
 * layers it was handed.
 *
 * The real component is exercised against a Mapbox double elsewhere; what has
 * to be proven HERE is the seam this repo keeps breaking — that the render site
 * actually passes the prop. A map that silently receives `undefined` looks
 * identical to one that received an empty campaign.
 */
vi.mock("@/components/engagement/location-display-map", () => ({
  LocationDisplayMap: ({ contextLayers }: { contextLayers?: { layers: Array<{ name: string }> } | null }) => (
    <div data-testid="location-display-map">
      {(contextLayers?.layers ?? []).map((layer) => (
        <span key={layer.name}>drawn under review: {layer.name}</span>
      ))}
    </div>
  ),
}));

import EngagementCampaignDetailPage from "@/app/(app)/engagement/[campaignId]/page";
import { CampaignCrashCorroboration } from "@/app/(app)/engagement/[campaignId]/_components/campaign-crash-corroboration";

async function renderPage(searchParams?: Record<string, string>) {
  render(
    await EngagementCampaignDetailPage({
      params: Promise.resolve({ campaignId: "50000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve(searchParams ?? {}),
    })
  );
}

/**
 * The console's four URL tabs, in the order the strip shows them. This file renders
 * only the open tab (`helpers/open-tab-only`), so an assertion only means something on the tab that
 * holds the content it names.
 */
const CAMPAIGN_TABS = ["setup", "responses", "analysis", "record"] as const;
type CampaignTab = (typeof CAMPAIGN_TABS)[number];

/**
 * Render one tab from a clean slate, for tests that read more than one tab.
 *
 * `arrange` re-arms any one-shot fixture before the render, and the paging
 * caches are dropped first, so every tab is rendered from the SAME failure (or
 * success) rather than the first tab consuming it and the rest reading the
 * defaults. A negative assertion checked on a tab rendered from the defaults
 * would pass for the wrong reason.
 */
async function renderTabAfresh(tab: CampaignTab, arrange?: () => void) {
  cleanup();
  itemsPaging.reset();
  categoriesPaging.reset();
  arrange?.();
  await renderPage({ tab });
}

describe("EngagementCampaignDetailPage", () => {
  it("mounts retained sources for an empty consultation with exact staff scope", async () => {
    itemsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    await renderPage({ tab: "analysis" });
    expect(JSON.parse(screen.getByTestId("synthesis-source-scope").textContent!)).toMatchObject({
      userId: "50000000-0000-4000-8000-000000000003", workspaceId: "50000000-0000-4000-8000-000000000002", campaignId: "50000000-0000-4000-8000-000000000001",
    });
    expect(screen.queryByTestId("engagement-synthesis-panel")).not.toBeInTheDocument();
  });
  it("keeps exact earlier synthesis visible after all current comments disappear", async () => {
    const existing = await campaignMaybeSingleMock();
    const synthesizedAt = "2026-09-01T12:00:00Z";
    campaignMaybeSingleMock.mockResolvedValueOnce({ ...existing, data: { ...existing.data, ai_synthesis_json: historical, ai_synthesized_at: synthesizedAt } });
    itemsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    await renderPage({ tab: "analysis" });
    expect(JSON.parse(screen.getByTestId("engagement-synthesis-panel").textContent!)).toEqual({ initialSynthesis: historical, initialSynthesizedAt: synthesizedAt, calendar: null });
    expect(screen.getByTestId("synthesis-source-scope")).toBeInTheDocument();
    expect(campaignSelectMock.mock.calls.some(([columns]) => columns?.includes("ai_synthesis_json") && columns.includes("ai_synthesized_at"))).toBe(true);
  });

  it("shows a retry instead of an empty staff-response builder when the read fails", async () => {
    closeLoopReadError = { message: "SYNTHETIC connection lost" };
    // The report-back builder lives on Responses, after the comments it answers.
    await renderPage({ tab: "responses" });
    expect(snapshotRpcMock).toHaveBeenCalledWith("read_engagement_response_snapshot", { p_campaign: "50000000-0000-4000-8000-000000000001", p_published_only: false });
    expect(snapshotRpcMock).toHaveBeenCalledWith("read_engagement_translation_snapshot", { p_campaign: "50000000-0000-4000-8000-000000000001" });
    expect(screen.getByRole("button", { name: "Retry loading responses" })).toBeEnabled();
    expect(screen.getByText(/Saved staff responses could not be loaded/)).toBeVisible();
    expect(screen.queryByText(/No entries yet/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Add entry$/i })).toBeDisabled();
  });

  it("passes every contribution to the paginated review workspace", async () => {
    itemsOrderMock.mockResolvedValue({ data: Array.from({ length: 1005 }, (_, index) => ({
      id: `full-item-${index + 1}`, campaign_id: "50000000-0000-4000-8000-000000000001", category_id: null,
      title: "Complete review feed", body: "Demonstration", status: "pending",
      source_type: "public_comment", updated_at: "2026-03-28T21:30:00.000Z",
    })), error: null });
    await renderPage({ tab: "responses" });
    const ids = screen.getByTestId("engagement-item-registry").textContent?.split(",");
    expect(ids).toHaveLength(1005);
    expect(ids?.at(-1)).toBe("full-item-1005");
  });

  it("offers all covered project targets and reads reports across their coverage", async () => {
    coverageRows.push({ project_id: "project-2", projects: { id: "project-2", name: "Second covered project" } });
    await renderPage({ tab: "record" });
    expect(JSON.parse(screen.getByTestId("report-targets").textContent ?? "null")).toEqual([
      { id: "project-1", name: "Downtown Mobility Plan" },
      { id: "project-2", name: "Second covered project" },
    ]);
    expect(reportsInMock).toHaveBeenCalledWith("project_id", ["project-1", "project-2"]);
  });

  it("buckets daily intake on the workspace calendar", async () => {
    // UTC+14 and UTC-11 are 25 hours apart, so their dates always differ.
    for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
      workspaceCalendarRow = { time_zone: timeZone, home_country_code: null };
      await renderPage({ tab: "analysis" });
      expect(screen.getByTestId("spatial-hotspot-tuner")).toHaveAttribute(
        "data-intake-last-day",
        todayIn(timeZone, new Date())
      );
      cleanup();
    }
  });

  it("hands the review-file date filters the workspace calendar", async () => {
    workspaceCalendarRow = { time_zone: "Asia/Tokyo", home_country_code: "JP" };
    await renderPage({ tab: "record" });
    expect(screen.getByTestId("engagement-review-files")).toHaveAttribute("data-time-zone", "Asia/Tokyo");
    cleanup();
    workspaceCalendarRow = { time_zone: "Pacific/Honolulu", home_country_code: "US" };
    await renderPage({ tab: "record" });
    expect(screen.getByTestId("engagement-review-files")).toHaveAttribute("data-time-zone", "Pacific/Honolulu");
  });

  it("shows report and comment times on the Record tab in the workspace calendar", async () => {
    workspaceCalendarRow = { time_zone: "Asia/Tokyo", home_country_code: "JP" };
    await renderPage({ tab: "record" });
    for (const label of [/^Last activity /, /^Updated .*Generated /, /^Updated (?!.*Generated)/]) {
      const stamps = screen.getAllByText(label);
      for (const stamp of stamps) expect(stamp).toHaveTextContent(/, \d{1,2}:\d\d [AP]M GMT\+9/);
    }
    expect(screen.queryByText(/\d UTC\b/)).toBeNull();
  });

  it("withholds report creation and discloses unreadable coverage", async () => {
    coverageError = { message: "connection lost" };
    await renderPage({ tab: "record" });
    expect(screen.queryByTestId("engagement-report-create-button")).toBeNull();
    expect(screen.getByText(/A report cannot be created because this campaign's projects could not be read/)).toBeVisible();
    expect(reportsInMock).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    // The paging fake caches its fixture per request; clear it per test.
    itemsPaging.reset();
    categoriesPaging.reset();
    vi.clearAllMocks();
    // clearAllMocks keeps queued Once values; a test that returns before
    // reading one would hand it to the next test under a shuffled order.
    campaignMaybeSingleMock.mockReset();
    coverageRows = [{ project_id: "project-1", projects: { id: "project-1", name: "Downtown Mobility Plan" } }];
    coverageError = null;

    contextLayerRows = [];
    contextLayerReadError = null;
    window.localStorage.clear();
    window.sessionStorage.clear();
    translationRows = [];
    translationReadError = null;
    sourceLocaleResult = { data: null, error: null };
    campaignPlaceResult = { data: null, error: null };
    projectPlaceResult = { data: null, error: null };
    workspaceHomeRow = null;
    workspaceCalendarRow = null;
    surveyQuestionsReadError = null;
    surveyResultsStandIn.value = null;
    surveyWaitingStandIn.value = { data: null, count: 0, error: null };
    closeLoopReadError = null;
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: "50000000-0000-4000-8000-000000000002", role: "admin" },
      error: null,
    });

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "50000000-0000-4000-8000-000000000003",
        },
      },
    });

    campaignMaybeSingleMock.mockResolvedValue({
      data: {
        id: "50000000-0000-4000-8000-000000000001",
        workspace_id: "50000000-0000-4000-8000-000000000002",
        project_id: "project-1",
        rtp_cycle_id: null,
        rtp_cycle_chapter_id: null,
        title: "Downtown listening campaign",
        summary: "Collect downtown safety feedback.",
        status: "active",
        engagement_type: "comment_collection",
        share_token: "share-token",
        public_description: null,
        allow_public_submissions: true,
        submissions_closed_at: null,
        created_at: "2026-03-01T00:00:00.000Z",
        updated_at: "2026-03-28T22:00:00.000Z",
      },
      error: null,
    });

    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: "project-1",
        workspace_id: "50000000-0000-4000-8000-000000000002",
        name: "Downtown Mobility Plan",
        summary: "Planning effort focused on corridor safety and access.",
        status: "active",
        plan_type: "corridor_plan",
        delivery_phase: "analysis",
        updated_at: "2026-03-28T22:00:00.000Z",
      },
      error: null,
    });

    projectOrderMock.mockResolvedValue({
      data: [{ id: "project-1", name: "Downtown Mobility Plan" }],
      error: null,
    });

    categoriesOrderCreatedMock.mockResolvedValue({
      data: [
        {
          id: "50000000-0000-4000-8000-000000000004",
          campaign_id: "50000000-0000-4000-8000-000000000001",
          label: "Safety",
          slug: "safety",
          description: "Safety comments",
          sort_order: 0,
          created_at: "2026-03-01T00:00:00.000Z",
          updated_at: "2026-03-28T21:00:00.000Z",
        },
      ],
      error: null,
    });

    itemsOrderMock.mockResolvedValue({
      data: [
        {
          id: "item-1",
          campaign_id: "50000000-0000-4000-8000-000000000001",
          category_id: "50000000-0000-4000-8000-000000000004",
          title: "Safer crossings",
          body: "Add a protected crossing.",
          submitted_by: "Resident",
          status: "approved",
          source_type: "public_comment",
          moderation_notes: null,
          latitude: 34.1,
          longitude: -118.2,
          metadata_json: {},
          created_at: "2026-03-28T20:00:00.000Z",
          updated_at: "2026-03-28T21:30:00.000Z",
        },
      ],
      error: null,
    });

    reportsOrderMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          project_id: "project-1",
          title: "Downtown Safety Packet",
          report_type: "project_status",
          status: "generated",
          generated_at: "2026-03-28T20:00:00.000Z",
          updated_at: "2026-03-28T22:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-2",
          project_id: "project-1",
          title: "Board Packet",
          report_type: "board_packet",
          status: "generated",
          generated_at: "2026-03-28T19:00:00.000Z",
          updated_at: "2026-03-28T19:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      error: null,
    });

    reportSectionsInMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          section_key: "engagement_summary",
          enabled: true,
          config_json: { campaignId: "50000000-0000-4000-8000-000000000001" },
        },
      ],
      error: null,
    });

    reportArtifactsInMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
        },
        {
          report_id: "report-2",
          generated_at: "2026-03-28T19:00:00.000Z",
        },
      ],
      error: null,
    });

    readClock.reset();
    // Wrapped per call, so a test that turns the clock on gets timed reads.
    createClientMock.mockImplementation(async () =>
      readClock.wrap({
        auth: { getUser: authGetUserMock },
        from: fromMock,
        rpc: (name: string, args: { p_campaign: string; p_published_only: boolean }) =>
          pageableRpc(snapshotRpcMock(name, args)),
      })
    );
  });

  it("keeps each resident's connection code and browser string out of the browser", async () => {
    itemsOrderMock.mockResolvedValue({
      data: [
        {
          id: "item-1",
          campaign_id: "50000000-0000-4000-8000-000000000001",
          category_id: "50000000-0000-4000-8000-000000000004",
          title: "Safer crossings",
          body: "Add a protected crossing.",
          submitted_by: "Resident",
          status: "pending",
          source_type: "public",
          moderation_notes: "Check the corner named.",
          latitude: 34.1,
          longitude: -118.2,
          geometry: null,
          photo_path: "campaign/item-1.jpg",
          votes_count: 3,
          parent_item_id: null,
          metadata_json: {
            submitted_via: "public_portal",
            source_fingerprint: "c0ffee0123456789abcdef01",
            device_fingerprint: "deadbeef0123456789abcdef",
            user_agent: "SYNTHETIC-BROWSER/1.0",
            referer_host: "synthetic.example",
          },
          created_at: "2026-03-28T20:00:00.000Z",
          updated_at: "2026-03-28T21:30:00.000Z",
        },
      ],
      error: null,
    });

    await renderPage({ tab: "responses" });

    const sent = [screen.getByTestId("engagement-bulk-moderation"), screen.getByTestId("engagement-item-registry")].map(
      (list) => list.getAttribute("data-items") ?? ""
    );
    for (const payload of sent) {
      expect(payload).not.toMatch(/metadata_json|fingerprint|c0ffee|deadbeef|SYNTHETIC-BROWSER|synthetic\.example/);
      // The control: what a reviewer reads still arrives.
      expect(payload).toContain("Add a protected crossing.");
    }
    // Everything each list uses, and nothing else.
    expect(JSON.parse(sent[0])).toEqual([
      {
        id: "item-1",
        campaign_id: "50000000-0000-4000-8000-000000000001",
        category_id: "50000000-0000-4000-8000-000000000004",
        title: "Safer crossings",
        body: "Add a protected crossing.",
        status: "pending",
        source_type: "public",
        updated_at: "2026-03-28T21:30:00.000Z",
      },
    ]);
    expect(JSON.parse(sent[1])).toEqual([
      {
        id: "item-1",
        campaign_id: "50000000-0000-4000-8000-000000000001",
        category_id: "50000000-0000-4000-8000-000000000004",
        title: "Safer crossings",
        body: "Add a protected crossing.",
        submitted_by: "Resident",
        status: "pending",
        source_type: "public",
        moderation_notes: "Check the corner named.",
        latitude: 34.1,
        longitude: -118.2,
        geometry: null,
        votes_count: 3,
        parent_item_id: null,
        photo_url: "/api/engagement/campaigns/50000000-0000-4000-8000-000000000001/attachments?itemId=item-1",
        updated_at: "2026-03-28T21:30:00.000Z",
      },
    ]);
  });

  describe("comparing two survey questions", () => {
    const question = (id: string) => ({ id, question_type: "single_choice", prompt: `${id}?`, config_json: {}, options: [] });
    const version = { id: "saved", created_at: "2026-02-03T17:00:00Z", questions: ["travel", "wait", "want"].map(question) } as unknown as SurveyComparisonVersion;
    const address = { compareVersion: "saved", compareRow: "want", compareColumn: "travel" };
    beforeEach(() => {
      surveyResultsStandIn.value = { approvedResponseCount: 40, questions: [], comparable: [version], error: null };
      surveyWaitingStandIn.value = { data: null, count: 3, error: null };
      loadSurveyComparisonMock.mockResolvedValue({ error: null, comparison: {
        state: "shown", responses: 40, hidden: true,
        columns: [{ label: "Bus", total: 21 }], rows: [{ label: "Shelters", total: 20, cells: [15] }, { label: "Lanes", total: null, cells: [null] }],
      } });
    });

    it("reads nothing until two questions are chosen, then opens the pair in the address for a viewer", async () => {
      membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "50000000-0000-4000-8000-000000000002", role: "viewer" }, error: null });
      await renderPage({ tab: "responses", crashRadius: "400" });
      expect(loadSurveyComparisonMock).not.toHaveBeenCalled();
      const form = screen.getByRole("button", { name: "Compare" }).closest("form") as HTMLFormElement;
      expect(Object.fromEntries(new FormData(form))).toEqual({ tab: "responses", crashRadius: "400", compareVersion: "saved", compareRow: "travel", compareColumn: "wait" });
      cleanup();

      await renderPage({ tab: "responses", ...address });
      expect(loadSurveyComparisonMock).toHaveBeenCalledWith(expect.anything(), "50000000-0000-4000-8000-000000000001",
        expect.objectContaining({ version, row: version.questions[2], column: version.questions[0] }));
      expect(screen.getByRole("cell", { name: "15 · 75%" })).toBeInTheDocument();
      expect(screen.getByText(/3 responses waiting for review/)).toBeInTheDocument();
      // The heading and the note wrap on a phone, because only the table is in the
      // part that scrolls sideways. They still name and describe the table.
      const table = screen.getByRole("table", { name: "want? × travel?" });
      expect(table).toHaveAccessibleDescription(/^40 approved responses .*Small groups are hidden\.$/);
      const scroller = screen.getByRole("region", { name: "Answer comparison" });
      expect(scroller).toContainElement(table);
      expect(scroller).not.toHaveTextContent("want? × travel?");
      expect(scroller).not.toHaveTextContent("40 approved responses");
      // The answer names stay put while the counts scroll under them.
      for (const label of [...within(table).getAllByRole("rowheader"), within(table).getByRole("columnheader", { name: "Answer" })]) {
        expect(label).toHaveClass("sticky", "left-0", "bg-card");
      }
    });

    it("compares nothing for someone whose role could not be confirmed, or an address from another survey", async () => {
      await renderPage({ tab: "responses", ...address, compareColumn: "elsewhere" });
      expect(screen.getByRole("alert")).toHaveTextContent("Choose two different questions from the same survey version.");
      cleanup();
      membershipMaybeSingleMock.mockResolvedValue({ data: null, error: null });
      await renderPage({ tab: "responses", ...address });
      expect(document.getElementById("compare-answers")).toBeNull();
      expect(loadSurveyComparisonMock).not.toHaveBeenCalled();
    });

    it("captions a table only with what the table shows", async () => {
      await renderPage({ tab: "responses", ...address });
      // The note travels with a printed or copied table, to a reader with no result cards.
      const table = screen.getByRole("table");
      expect(table).toHaveAccessibleDescription(/Small groups are hidden\.$/);
      expect(table).not.toHaveAccessibleDescription(/card/i);
    });

    it("explains a link even when a third question decides both", async () => {
      loadSurveyComparisonMock.mockResolvedValue({ error: null, comparison: { state: "linked" } });
      await renderPage({ tab: "responses", ...address });
      // True whether one question decides the other or an earlier one decides both.
      expect(screen.getByText("A show-when rule links these questions, so this table could reveal small groups and is not shown.")).toBeInTheDocument();
      expect(screen.queryByRole("table")).toBeNull();
    });

    it("names a failed comparison read", async () => {
      loadSurveyComparisonMock.mockResolvedValue({ comparison: null, error: { message: "timeout" } });
      await renderPage({ tab: "responses", ...address });
      expect(screen.getByText(/could not read the survey comparison/)).toBeInTheDocument();
      expect(screen.getByText("The answers could not be read. Reload to try again.")).toBeInTheDocument();
    });
  });

  describe("survey responses waiting for review", () => {
    const waitingLink = (name: string) => screen.queryByRole("link", { name });

    it("says how many wait in the header of every tab, with a way to the review list", async () => {
      surveyWaitingStandIn.value = { data: null, count: 3, error: null };
      for (const tab of CAMPAIGN_TABS) {
        await renderTabAfresh(tab);
        // To the list itself: on Responses a link to the tab alone would go nowhere.
        expect(waitingLink("3 survey responses waiting")).toHaveAttribute(
          "href",
          "/engagement/50000000-0000-4000-8000-000000000001?tab=responses#survey-review"
        );
      }
      // The last tab rendered is not Responses, so the list is not in the page yet.
      expect(document.getElementById("survey-review")).toBeNull();
      await renderTabAfresh("responses");
      expect(document.getElementById("survey-review")).toHaveTextContent("Survey responses");

      await renderTabAfresh("record", () => {
        surveyWaitingStandIn.value = { data: null, count: 1, error: null };
      });
      expect(waitingLink("1 survey response waiting")).toBeInTheDocument();
    });

    it("keeps the rest of the address on the way to the review list, as the tab strip does", async () => {
      surveyWaitingStandIn.value = { data: null, count: 3, error: null };
      await renderPage({ tab: "analysis", projectId: "50000000-0000-4000-8000-000000000009", crashRadius: "400" });

      const kept = "/engagement/50000000-0000-4000-8000-000000000001?tab=responses&projectId=50000000-0000-4000-8000-000000000009&crashRadius=400";
      expect(waitingLink("3 survey responses waiting")).toHaveAttribute("href", `${kept}#survey-review`);
      expect(document.querySelector('[data-page-tab="responses"]')).toHaveAttribute("href", kept);
    });

    it("says nothing when none wait", async () => {
      await renderPage({ tab: "record" });
      expect(screen.queryByText(/survey responses? waiting/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Partial campaign data unavailable/i)).not.toBeInTheDocument();
    });

    it("tells a viewer the count without a link to a list they cannot open", async () => {
      surveyWaitingStandIn.value = { data: null, count: 2, error: null };
      membershipMaybeSingleMock.mockResolvedValue({
        data: { workspace_id: "50000000-0000-4000-8000-000000000002", role: "viewer" },
        error: null,
      });
      await renderPage({ tab: "record" });

      expect(screen.getByText("2 survey responses waiting")).toBeInTheDocument();
      expect(waitingLink("2 survey responses waiting")).not.toBeInTheDocument();
    });

    it("names an unread count as unread instead of showing none waiting", async () => {
      surveyWaitingStandIn.value = { data: null, count: null, error: { message: "statement timeout" } };
      await renderPage({ tab: "record" });

      expect(screen.queryByText(/survey responses? waiting/)).not.toBeInTheDocument();
      expect(
        screen.getByText(/This page could not read how many survey responses wait for review\./)
      ).toBeInTheDocument();
    });
  });

  describe("the nearby collisions", () => {
    const crashReads = () =>
      snapshotRpcMock.mock.calls.filter(([name]) => name === "engagement_items_with_nearby_crashes").length;

    it("shows the Analysis tab while the collisions are still being read", async () => {
      const answer = snapshotRpcMock.getMockImplementation()!;
      onTestFinished(() => void snapshotRpcMock.mockImplementation(answer));
      snapshotRpcMock.mockImplementation((name, args) =>
        name === "engagement_items_with_nearby_crashes" ? new Promise(() => {}) : answer(name, args)
      );
      await renderPage({ tab: "analysis" });

      expect(screen.getByText("Loading reported collisions…")).toBeInTheDocument();
      expect(screen.getByText("Source and geography breakdown")).toBeInTheDocument();
      expect(screen.queryByText(/Partial campaign data unavailable/i)).not.toBeInTheDocument();
      expect(crashReads()).toBeGreaterThan(0);
    });

    it("does not ask for them on the other tabs", async () => {
      // The server runs every element it is handed, also inside a closed tab, and this
      // file renders only the open one. So look at what the page returns.
      const holds = (node: ReactNode): boolean =>
        Children.toArray(node).some(
          (child) =>
            isValidElement<{ children?: ReactNode }>(child) &&
            (child.type === CampaignCrashCorroboration || holds(child.props.children))
        );
      const asks = async (tab: string) =>
        holds(
          await EngagementCampaignDetailPage({
            params: Promise.resolve({ campaignId: "50000000-0000-4000-8000-000000000001" }),
            searchParams: Promise.resolve({ tab }),
          })
        );
      expect(await asks("analysis")).toBe(true);
      for (const tab of ["setup", "responses", "record"]) expect(await asks(tab), tab).toBe(false);
      expect(crashReads()).toBe(0);
    });

    it("says once that they could not be read", async () => {
      const failed = { data: null, error: { message: "canceling statement due to statement timeout" } };
      render(
        await CampaignCrashCorroboration({
          supabase: { rpc: () => pageableRpc(Promise.resolve(failed)) } as never,
          campaign: { id: "campaign-1", workspace_id: "workspace-1" },
          query: {},
          items: [],
        })
      );
      expect(screen.getAllByText("Reported collision data unavailable")).toHaveLength(1);
      expect(screen.queryByText("No mapped approved comments")).not.toBeInTheDocument();
    });
  });

  describe("the reads run together", () => {
    it("waits for no more than four reads in a row once the campaign is known", async () => {
      readClock.on = true;
      await renderPage({ tab: "responses" });

      // The campaign row is the first read. The longest chain after it is the
      // covered projects (a page, then the empty page that ends the list), their
      // reports, then those reports' sections and packets.
      expect(readClock.deepest - 1).toBeLessThanOrEqual(4);
      expect(screen.getByTestId("engagement-item-registry")).toHaveTextContent("item-1");
    });

    it("asks for no survey answers until the member's own read has found the campaign", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });
      await expect(renderPage()).rejects.toThrow("notFound");
      expect(readClock.serviceRoleClients).toBe(0);

      cleanup();
      campaignMaybeSingleMock.mockResolvedValueOnce({ data: null, error: { message: "permission denied" } });
      await renderPage();
      expect(readClock.serviceRoleClients).toBe(0);

      // The control: a campaign the member can read does get its survey results.
      cleanup();
      await renderPage();
      expect(readClock.serviceRoleClients).toBeGreaterThan(0);
    });

    it("names failed reads in the same order as before", async () => {
      categoriesOrderCreatedMock.mockResolvedValue({ data: null, error: { message: "statement timeout" } });
      surveyResultsStandIn.value = { approvedResponseCount: 0, questions: [], comparable: [], error: { message: "statement timeout" } };
      reportSectionsInMock.mockResolvedValue({ data: null, error: { message: "statement timeout" } });

      await renderPage({ tab: "responses" });

      expect(
        screen.getByText(
          /This page could not read this campaign's comment categories, this campaign's survey results and which reports name this campaign as a source\./
        )
      ).toBeInTheDocument();
    });
  });

  it("marks unfinished handoff checks when no comments have arrived", async () => {
    itemsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    await renderPage({ tab: "record" });
    expect(screen.getAllByText("To do").length).toBeGreaterThan(0);
  });

  it("surfaces campaign-linked packet freshness guidance and handoff readiness", async () => {
    surveyWaitingStandIn.value = { data: null, count: 2, error: null };
    await renderPage({ tab: "record" });
    expect(screen.getByTestId("engagement-report-create-button")).toHaveAttribute("data-waiting", "2");

    expect(screen.getByText(/Handoff checks/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Categories defined/)).toHaveLength(1);
    expect(screen.getAllByText("Done").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Nearly ready/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/close the campaign when you stop taking comments/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Linked reports" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Comments for the report appendix" })).toBeInTheDocument();
    expect(screen.getByText("1 approved public comment can go in the appendix")).toBeInTheDocument();
    expect(screen.getByText(/does not show that the comments are representative or legally sufficient/i)).toBeInTheDocument();
    expect(screen.getByText("Comment matrix preview")).toBeInTheDocument();
    expect(screen.getByText("1 included · 0 held · 0 staff or private left out")).toBeInTheDocument();
    expect(screen.getByText("Included")).toBeInTheDocument();
    expect(screen.getByText("Downtown Safety Packet needs attention")).toBeInTheDocument();
    expect(screen.getByText(/Refresh recommended/i)).toBeInTheDocument();
    expect(screen.getAllByText("1 report needs attention")).toHaveLength(2);
    expect(screen.getByTestId("engagement-report-create-button")).toHaveTextContent(
      /Downtown Safety Packet/i
    );
  });

  it("keeps explicit campaign packet guidance current when the newest artifact is fresher than the report row", async () => {
    reportsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-1",
          project_id: "project-1",
          title: "Downtown Safety Packet",
          report_type: "project_status",
          status: "generated",
          generated_at: null,
          updated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      error: null,
    });
    reportArtifactsInMock.mockResolvedValueOnce({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:30:00.000Z",
        },
      ],
      error: null,
    });

    await renderPage({ tab: "record" });

    expect(screen.getAllByText(/Packet current/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Refresh recommended/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("engagement-report-create-button")).toHaveTextContent(
      /Downtown Safety Packet/i
    );
    expect(screen.getAllByText(/run release review on the current packet/i).length).toBeGreaterThan(0);
  });

  it("shows comment matrix inclusion, duplicate hold, and internal/private exclusion posture", async () => {
    itemsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "item-1",
          campaign_id: "50000000-0000-4000-8000-000000000001",
          category_id: "50000000-0000-4000-8000-000000000004",
          title: "Safer crossings",
          body: "Add a protected crossing.",
          submitted_by: "Resident",
          status: "approved",
          source_type: "public",
          moderation_notes: "Duplicate reviewed - canonical public comment.",
          latitude: 34.1,
          longitude: -118.2,
          metadata_json: { body_fingerprint: "crossing" },
          created_at: "2026-03-28T20:00:00.000Z",
          updated_at: "2026-03-28T21:30:00.000Z",
        },
        {
          id: "item-2",
          campaign_id: "50000000-0000-4000-8000-000000000001",
          category_id: "50000000-0000-4000-8000-000000000004",
          title: "Safer crossings",
          body: "Add a protected crossing.",
          submitted_by: "Resident 2",
          status: "approved",
          source_type: "public",
          moderation_notes: null,
          latitude: null,
          longitude: null,
          metadata_json: { body_fingerprint: "crossing" },
          created_at: "2026-03-28T20:05:00.000Z",
          updated_at: "2026-03-28T21:35:00.000Z",
        },
        {
          id: "item-3",
          campaign_id: "50000000-0000-4000-8000-000000000001",
          category_id: "50000000-0000-4000-8000-000000000004",
          title: "Staff assignment note",
          body: "Follow up internally before the board packet.",
          submitted_by: "Planner",
          status: "approved",
          source_type: "internal",
          moderation_notes: null,
          latitude: null,
          longitude: null,
          metadata_json: { visibility: "private" },
          created_at: "2026-03-28T20:10:00.000Z",
          updated_at: "2026-03-28T21:40:00.000Z",
        },
      ],
      error: null,
    });

    await renderPage({ tab: "record" });

    expect(screen.getByText("1 included · 1 held · 1 staff or private left out")).toBeInTheDocument();
    expect(screen.getAllByText("Held: possible duplicate").length).toBeGreaterThan(0);
    expect(screen.getByText("Left out: staff or private note")).toBeInTheDocument();
    expect(screen.getByText(/does not show that the comments are representative, legally sufficient/i)).toBeInTheDocument();
  });

  it("hoists the compact public-link block into the console header", async () => {
    await renderPage();

    expect(screen.getByTestId("engagement-public-link-compact")).toBeInTheDocument();
  });

  it("surfaces the create-success public-link explainer only when arriving from creation", async () => {
    await renderPage({ created: "1" });

    expect(screen.getByText(/Campaign created\./)).toBeInTheDocument();
    // The seeded campaign is active with a token → the banner may call the link live.
    expect(screen.getByText(/public link is live/i)).toBeInTheDocument();
  });

  it("keeps the create-success banner honest for a campaign with no live portal", async () => {
    campaignMaybeSingleMock.mockResolvedValueOnce({
      data: {
        id: "50000000-0000-4000-8000-000000000001",
        workspace_id: "50000000-0000-4000-8000-000000000002",
        project_id: "project-1",
        rtp_cycle_id: null,
        rtp_cycle_chapter_id: null,
        title: "Downtown listening campaign",
        summary: "Collect downtown safety feedback.",
        status: "draft",
        engagement_type: "comment_collection",
        share_token: null,
        public_description: null,
        allow_public_submissions: false,
        submissions_closed_at: null,
        created_at: "2026-03-01T00:00:00.000Z",
        updated_at: "2026-03-28T22:00:00.000Z",
      },
      error: null,
    });

    await renderPage({ created: "1" });

    expect(screen.getByText(/Campaign created\./)).toBeInTheDocument();
    expect(screen.getByText(/private until you publish it in Setup/i)).toBeInTheDocument();
    expect(screen.queryByText(/public link is live/i)).toBeNull();
  });

  it("does not show the create-success banner on a normal visit", async () => {
    await renderPage();

    expect(screen.queryByText(/Campaign created\./)).toBeNull();
  });

  it("shows the empty report state when no reports exist for the linked project", async () => {
    reportsOrderMock.mockResolvedValueOnce({ data: [], error: null });

    await renderPage({ tab: "record" });

    expect(
      screen.getByText(/No project reports yet/i)
    ).toBeInTheDocument();
  });

  /**
   * THE REACHABILITY SEAM.
   *
   * The importer, the route, the storage, the RLS and the paint module were all
   * built and all tested, and `EngagementContextLayersPanel` appeared in no file
   * outside `src/test/` — so no operator could upload a layer and no resident
   * could see one. A capability a planner cannot reach has not shipped, however
   * green its unit tests are, and this console is where an operator reaches this
   * one. These assertions are on the rendered page for that reason.
   */
  describe("the campaign's GIS context layers", () => {
    it("puts the upload panel on the console a planner actually opens", async () => {
      await renderPage({ tab: "setup" });

      expect(screen.getByText(/Project map layers/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /add layer/i })).toBeInTheDocument();
      expect(screen.getByLabelText(/Layer file/i)).toBeInTheDocument();
    });

    it("lists an uploaded layer and hands the published one to the review map", async () => {
      contextLayerRows = [
        contextLayerRow(),
        contextLayerRow({ id: "layer-2", name: "Draft parcels", visible_to_participants: false }),
      ];

      // The layer list lives on Setup…
      await renderTabAfresh("setup");

      // Both layers are the operator's business…
      expect(screen.getByText("Proposed alignment")).toBeInTheDocument();
      expect(screen.getByText("Draft parcels")).toBeInTheDocument();
      expect(screen.getByText("Public")).toBeInTheDocument();
      expect(screen.getByText("Hidden")).toBeInTheDocument();

      // …the review map on Responses, so the negative below is checked on the
      // tab where unpublished geometry would be drawn if it leaked.
      await renderTabAfresh("responses");

      // …but only the published one reaches a map, and it reaches it by name.
      expect(screen.getByText(/drawn under review: Proposed alignment/)).toBeInTheDocument();
      expect(screen.queryByText(/drawn under review: Draft parcels/)).not.toBeInTheDocument();
    });

    it("offers a viewer no control the upload route would refuse", async () => {
      // Driven through the same `loadCampaignAccess` gate the route uses, so the
      // console and the API cannot come to disagree about who gets a button.
      membershipMaybeSingleMock.mockResolvedValue({
        data: { workspace_id: "50000000-0000-4000-8000-000000000002", role: "viewer" },
        error: null,
      });
      contextLayerRows = [contextLayerRow()];

      await renderPage({ tab: "setup" });

      expect(screen.getByText("Proposed alignment")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /add layer/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /show to participants/i })).not.toBeInTheDocument();
      expect(screen.getAllByText("Your role has read-only access.")).toHaveLength(1);
    });

    it("offers a viewer no survey control the question routes would refuse", async () => {
      // The same `engagement.write` answer the survey routes give. A viewer saw
      // every button and each one ended in "Workspace access denied".
      await renderPage({ tab: "setup" });
      expect(screen.getByRole("button", { name: /add question/i })).toBeInTheDocument();

      await renderTabAfresh("setup", () =>
        membershipMaybeSingleMock.mockResolvedValue({
          data: { workspace_id: "50000000-0000-4000-8000-000000000002", role: "viewer" },
          error: null,
        })
      );
      expect(screen.getByText("Survey and form questions")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /add question/i })).not.toBeInTheDocument();
      expect(screen.getAllByText("Your role has read-only access.")).toHaveLength(1);
    });

    it("says the layer list could not be read instead of showing a campaign with none", async () => {
      contextLayerReadError = { message: "connection reset" };

      await renderPage({ tab: "setup" });

      expect(screen.getByText(/could not be read/i)).toBeInTheDocument();
      expect(screen.getByText(/not a finding/i)).toBeInTheDocument();
      expect(screen.queryByText(/No map layers yet/i)).not.toBeInTheDocument();
    });
  });

  /**
   * THE REACHABILITY SEAM FOR TRANSLATION.
   *
   * Six times this week a capability shipped complete, tested and role-gated,
   * and no planner could reach it — a prop never passed at the render site, a
   * column never added to a `.select()`, a loader with no caller. The
   * translation store, its resolver and every participant surface already
   * existed and NOTHING WROTE THEM, which is the same defect one step earlier.
   *
   * So these assertions are at the point where a translation becomes SOMETHING
   * A PERSON DOES: the panel is on the console an operator opens, it was handed
   * this campaign's real strings, its controls follow the same role decision the
   * write route enforces, and a failed read is not rendered as an untranslated
   * campaign.
   */
  describe("the campaign's translations", () => {
    it("puts the translation panel on the console an operator actually opens", async () => {
      await renderPage({ tab: "setup" });

      expect(
        screen.getByRole("heading", { name: /Public page translations/i })
      ).toBeInTheDocument();
    });

    it("hands the panel this campaign's own strings, not an empty inventory", async () => {
      await renderPage({ tab: "setup" });

      // The seam: these strings exist inside the panel only because the page
      // built the inventory and passed it. A panel handed `undefined` renders
      // the same chrome with nothing to translate, which looks identical to a
      // campaign that has no participant-facing text.
      const campaignGroup = screen.getByRole("region", { name: "This campaign" });
      expect(within(campaignGroup).getByText("Campaign title")).toBeInTheDocument();
      expect(within(campaignGroup).getByText("Downtown listening campaign")).toBeInTheDocument();
      expect(within(campaignGroup).getByText("Campaign summary")).toBeInTheDocument();
      expect(within(campaignGroup).getByText("Collect downtown safety feedback.")).toBeInTheDocument();
      // …and the category the campaign really has, under its own heading.
      const topicGroup = screen.getByRole("region", { name: "Topic: Safety" });
      expect(within(topicGroup).getByText("Topic name")).toBeInTheDocument();
      expect(within(topicGroup).getByText("Safety comments")).toBeInTheDocument();
    });

    it("gives every editor the target language's own direction and language tag", async () => {
      await renderPage({ tab: "setup" });

      // Arabic and Farsi are two of the eleven. An editor that reads
      // left-to-right is unusable for them, and a screen reader told the wrong
      // language is close to unintelligible — so this is asserted on the real
      // control, not on a constant.
      const editors = screen.getAllByLabelText(/^In .*Spanish/);
      expect(editors.length).toBeGreaterThan(0);
      expect(editors[0]).toHaveAttribute("lang", "es");
      expect(editors[0]).toHaveAttribute("dir", "ltr");
    });

    it("shows what a language can be claimed to be, per language", async () => {
      translationRows = [
        {
          entity_type: "campaign",
          entity_id: "50000000-0000-4000-8000-000000000001",
          field: "title",
          locale: "es",
          translated_text: "Campaña de escucha del centro",
          source: "operator",
          machine_model: null,
          source_text_hash: null,
        },
      ];

      await renderPage({ tab: "setup" });

      // One of four strings translated is PARTLY translated, and the panel says
      // so rather than rounding up to a language the agency has published in.
      expect(screen.getByText(/Your text: 1 of 4 strings translated/)).toBeInTheDocument();
      expect(screen.getAllByText("Partly translated").length).toBeGreaterThan(0);
      expect(screen.getByText("Your agency’s wording")).toBeInTheDocument();
    });

    it("marks a machine translation as machine and says what accepting it does", async () => {
      translationRows = [
        {
          entity_type: "campaign",
          entity_id: "50000000-0000-4000-8000-000000000001",
          field: "title",
          locale: "es",
          translated_text: "Campaña de escucha del centro",
          source: "machine",
          machine_model: "claude-haiku-4-5-20251001",
          source_text_hash: null,
        },
      ];

      await renderPage({ tab: "setup" });

      expect(screen.getByText(/Machine translation: participants are told/)).toBeInTheDocument();
      // The consequence, before the click: accepting removes the caveat a
      // resident is reading and publishes the words as the agency's own.
      expect(screen.getByText(/Accepting makes these words your agency's own/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /accept as our wording/i })).toBeInTheDocument();
    });

    it("offers a viewer no translation control the route would refuse", async () => {
      membershipMaybeSingleMock.mockResolvedValue({
        data: { workspace_id: "50000000-0000-4000-8000-000000000002", role: "viewer" },
        error: null,
      });

      await renderPage({ tab: "setup" });

      // A viewer still sees coverage — "what have we published in Spanish" is a
      // question they are entitled to answer — and gets no way to change it.
      // One card per language that is not the campaign's own, DERIVED from the
      // taxonomy: this was a hardcoded 10 until the 2026 expansion, which is a
      // number that says nothing about the behaviour under test and breaks every
      // time the portal learns a language.
      expect(screen.getAllByText(/Your text: 0 of 4 strings translated/)).toHaveLength(
        PORTAL_LOCALES.length - 1
      );
      expect(screen.queryByRole("button", { name: /save as our wording/i })).not.toBeInTheDocument();
      expect(screen.getAllByText("Your role has read-only access.")).toHaveLength(1);
    });

    it("says coverage is unknown rather than zero when the translations cannot be read", async () => {
      // The live state of any deployment that has not applied 20260729000004.
      translationReadError = { message: 'relation "engagement_content_translations" does not exist' };

      await renderPage({ tab: "setup" });

      expect(screen.getByText(/Translation storage is not set up on this installation yet/i)).toBeInTheDocument();
      expect(screen.getByText(/That is not the same as none/)).toBeInTheDocument();
      // The claim that must not be made out of a database failure.
      expect(screen.queryByText("Not translated")).not.toBeInTheDocument();
      expect(screen.queryByText(/strings translated/)).not.toBeInTheDocument();
    });

    it("does not tell an operator nobody recorded a language it merely could not read", async () => {
      // The OTHER half of the same unapplied migration, and the one that was
      // getting through: 20260729000004 adds `default_content_locale` as well as
      // the table, and a missing COLUMN reports itself completely differently
      // from a missing table. The page was rendering that failure as "nobody has
      // recorded which language this campaign is written in" — a finding about
      // the agency, manufactured out of a query that never returned.
      sourceLocaleResult = {
        data: null,
        error: { message: "column engagement_campaigns.default_content_locale does not exist" },
      };

      await renderPage({ tab: "setup" });

      expect(screen.queryByText(/Nobody has recorded which language/)).not.toBeInTheDocument();
      expect(screen.getByText(/could not be read, so OpenPlan is falling back/)).toBeInTheDocument();
      // And it is a pending migration, not a fault to go investigating.
      expect(screen.getByText(/Translation storage is not set up on this installation yet/i)).toBeInTheDocument();
    });

    it("withholds coverage when part of what participants read could not be listed", async () => {
      // The translations read SUCCEEDS here; the survey questions do not. That
      // shrinks the list "complete" is measured against, and a shrunken list
      // rounds every language UP — the one direction of error this screen
      // cannot make, because "we published in Spanish" is said out loud from it.
      surveyQuestionsReadError = { message: "connection reset" };

      await renderPage({ tab: "setup" });

      expect(
        screen.getByText(/That is not the same as none/)
      ).toBeInTheDocument();
      expect(screen.queryByText(/strings translated/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /save as our wording/i })).not.toBeInTheDocument();
    });
  });

  /**
   * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER.
   *
   * Every read on this console used to be destructured as `const { data } =
   * await …`, which is the same `null` for "this campaign has no comments" and
   * "the query failed". The console's empty states are written for the first,
   * so a broken query rendered sentences a moderator has no way to doubt:
   * "No comments yet" on a live campaign says the community did not
   * respond, and "No categories yet" says the backlog is unclassified.
   *
   * The campaign read was worse than that: it was `if (!campaignData)
   * notFound()`, so a database error rendered the 404 page — a moderator told
   * their campaign does not exist while its share token is public and comments
   * are still arriving. "Could not be read" and "not there" are different
   * facts.
   *
   * Each case below pairs the failure with the success that must still read
   * normally. Without that pair a page that warned unconditionally would pass.
   */
  describe("a read that failed is not rendered as an answer", () => {
    it("says the campaign could not be read instead of 404ing it out of existence", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table engagement_campaigns" },
      });

      await renderPage();

      expect(notFoundMock).not.toHaveBeenCalled();
      expect(screen.getByText(/Campaign unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/permission denied for table engagement_campaigns/)).toBeInTheDocument();
      expect(screen.getByText(/not the same as the campaign not existing/i)).toBeInTheDocument();
    });

    it("still 404s a campaign that genuinely is not there", async () => {
      // The control for the case above: a real absence is still a 404. Without
      // it, "never call notFound" would pass and the page would render a
      // reassuring shell for a campaign that does not exist.
      campaignMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });

      await expect(renderPage()).rejects.toThrow("notFound");
      expect(notFoundMock).toHaveBeenCalled();
    });

    it("does not tell a moderator nobody commented when the comments could not be read", async () => {
      const failItems = () =>
        itemsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "statement timeout" } });

      // The false empties checked on EVERY tab: "No comments yet" is drawn
      // on Responses and Record, "Pending: 0" on Responses, and a single tab
      // would leave the others unwatched.
      for (const tab of CAMPAIGN_TABS) {
        await renderTabAfresh(tab, failItems);
        // Proof this tab was rendered from the failure, not from the defaults.
        expect(screen.getByText(/Partial campaign data unavailable/i)).toBeInTheDocument();
        // Said once. The strip marks the tabs and does not repeat the notice above it.
        expect(screen.queryByTestId("page-tabs-unreadable-notice")).not.toBeInTheDocument();
        expect(screen.getByTestId("page-tab-unreadable-responses")).toBeInTheDocument();
        expect(screen.queryByText("No comments yet")).not.toBeInTheDocument();
        expect(screen.queryByText("No flagged items")).not.toBeInTheDocument();
        expect(screen.queryByText("Pending: 0")).not.toBeInTheDocument();
      }

      await renderTabAfresh("responses", failItems);
      expect(screen.getByText(/Partial campaign data unavailable/i)).toBeInTheDocument();
      // Named in the top-of-page disclosure and again where the list would be.
      expect(screen.getAllByText(/the comments on this campaign/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/statement timeout/)).toBeInTheDocument();
      expect(screen.getByText(/Campaign comments unavailable/i)).toBeInTheDocument();
      // …and the moderation workload is withheld rather than reported as zero.
      expect(screen.getByText(/Moderation workload unavailable/i)).toBeInTheDocument();

      await renderTabAfresh("record", failItems);
      // The verdict above is computed over those comments, so it says so.
      expect(screen.getByText(/so these checks are incomplete/i)).toBeInTheDocument();
    });

    /**
     * THE FIRST PASS AT THE ABOVE GATED THE HEADER TILES AND THE WORKLOAD LIST
     * AND STOPPED THERE, while the handoff-readiness section below went on
     * rendering every comment-derived figure as a zero. The page's own
     * disclosure sentence promises the opposite in so many words — "shown as
     * unavailable rather than as zero" — so the banner was making a claim about
     * the page that the page did not honour.
     *
     * The sharpest of them was "0 uncategorized" carrying a SUCCESS tone: a
     * green verdict that the moderation backlog is clean, rendered out of a
     * comment table that could not be read. A tone is a finding, and no failed
     * query reaches one.
     */
    it("withholds every comment-derived figure in the handoff section, not just the header tiles", async () => {
      const failItems = () =>
        itemsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "statement timeout" } });

      // Checked on every tab, as it was when every tab was in the document: the
      // handoff section is on Record, but "uncategorized" and "0%" are drawn by
      // panels on other tabs too.
      for (const tab of CAMPAIGN_TABS) {
        await renderTabAfresh(tab, failItems);
        // Proof this tab was rendered from the failure, not from the defaults.
        expect(screen.getByText(/Partial campaign data unavailable/i)).toBeInTheDocument();
        // The green "clean backlog" verdict, and the coverage/export figures.
        expect(screen.queryByText(/0 uncategorized/)).not.toBeInTheDocument();
        expect(screen.queryByText(/0 ready for a report/)).not.toBeInTheDocument();
        expect(screen.queryByText(/still need a category/)).not.toBeInTheDocument();
        expect(screen.queryByText(/ready for map export/)).not.toBeInTheDocument();
        expect(screen.queryByText(/0 approved total/)).not.toBeInTheDocument();
        expect(screen.queryByText(/0 total items/)).not.toBeInTheDocument();
        expect(screen.queryByText("0%")).not.toBeInTheDocument();
      }

      await renderTabAfresh("record", failItems);
      // Withheld as a block, and said once rather than left to be inferred.
      expect(screen.getByText(/comment counts unavailable/i)).toBeInTheDocument();
    });

    /**
     * The packet button does not merely display the counts — it writes them into
     * the report's stored provenance through `buildEngagementHandoffProvenance`.
     * Seeded from an unread comment table it would record "0 total items" as a
     * captured fact about this campaign, and that record leaves the app with the
     * packet. This is the one place on the console where a failed read outlives
     * the render.
     */
    it("does not offer to seed a packet whose provenance would record unread counts as zero", async () => {
      itemsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "statement timeout" } });

      await renderPage({ tab: "record" });

      expect(screen.queryByTestId("engagement-report-create-button")).not.toBeInTheDocument();
      expect(screen.getByText(/A report cannot be created until the comments can be read/i)).toBeInTheDocument();
    });

    it("still offers the packet button and the coverage figures when the comments read succeeds", async () => {
      // The control for both cases above. Without it, a console that withheld
      // the packet button and every figure unconditionally would pass them —
      // and withholding a planner's own data is its own defect.
      itemsOrderMock.mockResolvedValueOnce({ data: [], error: null });

      await renderPage({ tab: "record" });

      expect(screen.getByTestId("engagement-report-create-button")).toBeInTheDocument();
      expect(screen.queryByText(/A report cannot be created/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/comment counts unavailable/i)).not.toBeInTheDocument();
      expect(screen.getByText(/0 uncategorized/)).toBeInTheDocument();
      expect(screen.getByText(/still need a category/)).toBeInTheDocument();
      expect(screen.getByText(/ready for map export/)).toBeInTheDocument();
    });

    it("still shows the ordinary empty intake state when the read succeeds and there is nothing", async () => {
      itemsOrderMock.mockResolvedValueOnce({ data: [], error: null });

      await renderPage();

      expect(screen.getByText("No comments yet")).toBeInTheDocument();
      expect(screen.getByText("No flagged items")).toBeInTheDocument();
      expect(screen.getByText("Pending: 0")).toBeInTheDocument();
      expect(screen.queryByText(/Moderation workload unavailable/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Partial campaign data unavailable/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Campaign comments unavailable/i)).not.toBeInTheDocument();
    });

    it("does not show a survey answer count that came back with a failed read", async () => {
      // Sessions read, answers or saved definitions not: the panel used to say
      // "3 approved responses" above "No active survey questions."
      surveyResultsStandIn.value = { approvedResponseCount: 3, questions: [], comparable: [], error: { message: "statement timeout" } };

      await renderPage({ tab: "responses" });

      expect(screen.getByText("Survey results unavailable")).toBeInTheDocument();
      expect(screen.queryByText(/3 approved responses/)).not.toBeInTheDocument();
      expect(screen.queryByText("No active survey questions.")).not.toBeInTheDocument();
      expect(screen.getByText(/Partial campaign data unavailable/i)).toBeInTheDocument();
      expect(screen.getAllByText(/this campaign's survey results/i).length).toBeGreaterThan(0);
    });

    it("says the survey results could not be read instead of dropping the panel", async () => {
      // The sessions read failed, so the count is 0 and the panel used to vanish.
      surveyResultsStandIn.value = { approvedResponseCount: 0, questions: [], comparable: [], error: { message: "permission denied" } };

      await renderPage({ tab: "responses" });

      expect(screen.getByText("Survey results unavailable")).toBeInTheDocument();
    });

    it("still shows the count when the survey reads answered, and nothing when nobody has", async () => {
      surveyResultsStandIn.value = { approvedResponseCount: 3, questions: [], comparable: [], error: null };
      await renderPage({ tab: "responses" });
      expect(screen.getByText(/3 approved responses/)).toBeInTheDocument();
      expect(screen.queryByText("Survey results unavailable")).not.toBeInTheDocument();

      await renderTabAfresh("responses", () => {
        surveyResultsStandIn.value = { approvedResponseCount: 0, questions: [], comparable: [], error: null };
      });
      expect(screen.queryByText("Response summary")).not.toBeInTheDocument();
      expect(screen.queryByText(/Partial campaign data unavailable/i)).not.toBeInTheDocument();
    });

    /*
      Survey results show approved responses only. A campaign whose responses
      were all still waiting showed "Review queue 0" above them and a blank
      where the results would be, so a planner could not tell 45 unreviewed
      responses from none.
    */
    it("says responses are waiting where the survey results would be", async () => {
      surveyResultsStandIn.value = { approvedResponseCount: 0, questions: [], comparable: [], error: null };
      surveyWaitingStandIn.value = { data: null, count: 45, error: null };

      await renderPage({ tab: "responses" });

      expect(screen.getByText("Response summary")).toBeInTheDocument();
      expect(screen.getByText("45 responses are waiting for review")).toBeInTheDocument();
      expect(screen.getByText("Results show approved responses.")).toBeInTheDocument();
    });

    it("says one response is waiting, and how many more wait beside approved results", async () => {
      surveyResultsStandIn.value = { approvedResponseCount: 0, questions: [], comparable: [], error: null };
      surveyWaitingStandIn.value = { data: null, count: 1, error: null };
      await renderPage({ tab: "responses" });
      expect(screen.getByText("1 response is waiting for review")).toBeInTheDocument();

      await renderTabAfresh("responses", () => {
        surveyResultsStandIn.value = { approvedResponseCount: 3, questions: [], comparable: [], error: null };
        surveyWaitingStandIn.value = { data: null, count: 2, error: null };
      });
      expect(screen.getByText(/3 approved responses\..* 2 more are waiting for review\./)).toBeInTheDocument();
      expect(screen.queryByText(/waiting for review$/)).not.toBeInTheDocument();
    });

    it("counts waiting survey responses in the review queue figure", async () => {
      surveyWaitingStandIn.value = { data: null, count: 2, error: null };

      await renderPage({ tab: "responses" });

      const card = screen.getByText("Review queue").closest(".module-summary-card") as HTMLElement;
      const commentsWaiting = Number(card.textContent?.match(/Comments: (\d+) pending, (\d+) flagged/)?.slice(1, 3).reduce((sum, n) => sum + Number(n), 0));
      expect(card).toHaveTextContent("Survey responses: 2 waiting.");
      expect(card.querySelector(".module-summary-value")).toHaveTextContent(String(commentsWaiting + 2));
      expect(screen.getByText("Survey responses waiting: 2")).toBeInTheDocument();
    });

    it("says the figure covers comments only when survey responses could not be counted", async () => {
      surveyWaitingStandIn.value = { data: null, count: null, error: { message: "statement timeout" } };

      await renderPage({ tab: "responses" });

      const card = screen.getByText("Review queue").closest(".module-summary-card") as HTMLElement;
      expect(card).toHaveTextContent(/Comments only: \d+ pending, \d+ flagged\. Survey responses could not be counted\./);
      expect(screen.getByText(/could not read how many survey responses wait for review/i)).toBeInTheDocument();
      // An unread count is not "none waiting": no note where results would be.
      expect(screen.queryByText(/waiting for review$/)).not.toBeInTheDocument();
    });

    it("keeps the comment-only wording and shows no results note when no survey response waits", async () => {
      surveyResultsStandIn.value = { approvedResponseCount: 0, questions: [], comparable: [], error: null };

      await renderPage({ tab: "responses" });

      const card = screen.getByText("Review queue").closest(".module-summary-card") as HTMLElement;
      expect(card).toHaveTextContent(/\d+ pending, \d+ flagged\./);
      expect(screen.queryByText("Response summary")).not.toBeInTheDocument();
    });

    it("does not present an unread category list as a campaign with no categories", async () => {
      categoriesOrderCreatedMock.mockResolvedValueOnce({
        data: null,
        error: { message: "connection reset" },
      });

      await renderPage({ tab: "setup" });

      expect(screen.queryByText("No categories yet")).not.toBeInTheDocument();
      expect(screen.getByText(/Comment categories unavailable/i)).toBeInTheDocument();
      // Matched on the planner's phrasing: the same label also appears in the
      // operator disclosure, beside the database's own message.
      expect(screen.getByText(/could not read this campaign's comment categories/i)).toBeInTheDocument();
    });

    it("still shows the ordinary empty category state when the read succeeds", async () => {
      categoriesOrderCreatedMock.mockResolvedValueOnce({ data: [], error: null });

      await renderPage({ tab: "setup" });

      expect(screen.getByText("No categories yet")).toBeInTheDocument();
      expect(screen.queryByText(/Comment categories unavailable/i)).not.toBeInTheDocument();
    });

    it("does not call a linked campaign unlinked because the project could not be read", async () => {
      const failProject = () =>
        projectMaybeSingleMock.mockResolvedValueOnce({
          data: null,
          error: { message: "connection reset" },
        });

      // "Unlinked" is drawn by the moderation summary on Responses as well as
      // the handoff section on Record, so every tab is checked.
      for (const tab of CAMPAIGN_TABS) {
        await renderTabAfresh(tab, failProject);
        // Proof this tab was rendered from the failure, not from the defaults.
        expect(screen.getByText(/Partial campaign data unavailable/i)).toBeInTheDocument();
        expect(screen.queryByText("Unlinked")).not.toBeInTheDocument();
        expect(screen.queryByText("No project linked yet")).not.toBeInTheDocument();
        expect(screen.queryByText("Unlinked project")).not.toBeInTheDocument();
      }

      await renderTabAfresh("record", failProject);
      // Said where the project would be named, and again where its reports
      // would have been listed.
      expect(screen.getByText(/The linked project could not be read/i)).toBeInTheDocument();
      expect(screen.getByText("Linked project unavailable")).toBeInTheDocument();
      expect(screen.getByText(/this campaign is linked to a project, but that project could not be read/i)).toBeInTheDocument();
    });

    it("does not say a project has no reports when the report list could not be read", async () => {
      reportsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "statement timeout" } });

      await renderPage({ tab: "record" });

      expect(screen.queryByText(/No project reports yet/i)).not.toBeInTheDocument();
      expect(screen.getByText(/Project reports unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/could not read reports on the linked project/i)).toBeInTheDocument();
    });

    it("does not label every report project-linked-only out of a failed section read", async () => {
      reportSectionsInMock.mockResolvedValueOnce({ data: null, error: { message: "connection reset" } });

      await renderPage({ tab: "record" });

      expect(screen.getByText(/Report sources unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/may use this campaign even though it says it does not/i)).toBeInTheDocument();
    });
  });

  /**
   * THE RTP ATTACHMENT, VISIBLE FROM THE CAMPAIGN SIDE.
   *
   * `rtp_cycle_id` / `rtp_cycle_chapter_id` were written by the RTP cycle
   * page's creator and read by NOTHING on this console — the link was invisible
   * from the campaign, so plan comments were re-associated by hand. These
   * assert the console now says which plan the campaign feeds, by title, with
   * a link to the cycle — and that a failed cycle read never renders as an
   * unattached campaign.
   */
  describe("the campaign's RTP attachment", () => {
    function attachedCampaignRow(overrides: Record<string, unknown> = {}) {
      return {
        id: "50000000-0000-4000-8000-000000000001",
        workspace_id: "50000000-0000-4000-8000-000000000002",
        project_id: "project-1",
        rtp_cycle_id: "cycle-1",
        rtp_cycle_chapter_id: null,
        title: "Downtown listening campaign",
        summary: "Collect downtown safety feedback.",
        status: "active",
        engagement_type: "comment_collection",
        share_token: "share-token",
        public_description: null,
        allow_public_submissions: true,
        submissions_closed_at: null,
        created_at: "2026-03-01T00:00:00.000Z",
        updated_at: "2026-03-28T22:00:00.000Z",
        ...overrides,
      };
    }

    it("asks the campaign row for the attachment columns it renders", async () => {
      // A mocked client returns the fixture whatever columns were asked for,
      // so this asserts on the projection string itself: dropping the columns
      // from the select would leave every other assertion here green while the
      // real page rendered an attachment that does not exist.
      await renderPage();

      const mainProjection = campaignSelectMock.mock.calls
        .map((call) => call[0])
        .find((columns) => typeof columns === "string" && columns.includes("workspace_id"));
      expect(mainProjection).toContain("rtp_cycle_id");
      expect(mainProjection).toContain("rtp_cycle_chapter_id");
    });

    it("says when the campaign is attached to no plan, and where to attach one", async () => {
      await renderPage({ tab: "setup" });

      expect(screen.getByText(/RTP attachment/)).toBeInTheDocument();
      expect(screen.getByText(/not attached to an RTP cycle/i)).toBeInTheDocument();
    });

    it("names the attached cycle by title and links to it", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({ data: attachedCampaignRow(), error: null });
      rtpCycleMaybeSingleMock.mockResolvedValueOnce({
        data: { id: "cycle-1", title: "2050 Regional Transportation Plan", status: "draft" },
        error: null,
      });

      await renderPage({ tab: "setup" });

      expect(screen.getByText("2050 Regional Transportation Plan")).toBeInTheDocument();
      expect(screen.getByText(/Comments land on the whole plan/i)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Open the RTP cycle/i })).toHaveAttribute("href", "/rtp/cycle-1");
      expect(screen.queryByText(/not attached to an RTP cycle/i)).not.toBeInTheDocument();
    });

    it("names the targeted chapter when one is set", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: attachedCampaignRow({ rtp_cycle_chapter_id: "chapter-1" }),
        error: null,
      });
      rtpCycleMaybeSingleMock.mockResolvedValueOnce({
        data: { id: "cycle-1", title: "2050 Regional Transportation Plan", status: "draft" },
        error: null,
      });
      rtpChapterMaybeSingleMock.mockResolvedValueOnce({
        data: { id: "chapter-1", title: "Financial element" },
        error: null,
      });

      await renderPage({ tab: "setup" });

      expect(screen.getByText(/Targeted chapter: Financial element/)).toBeInTheDocument();
      expect(screen.queryByText(/Comments land on the whole plan/i)).not.toBeInTheDocument();
    });

    it("does not render a failed cycle read as an unattached campaign", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({ data: attachedCampaignRow(), error: null });
      rtpCycleMaybeSingleMock.mockResolvedValueOnce({
        data: null,
        error: { message: "statement timeout" },
      });

      await renderPage({ tab: "setup" });

      expect(screen.getByText(/Linked RTP cycle unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/failed read, not a missing attachment/i)).toBeInTheDocument();
      expect(screen.queryByText(/not attached to an RTP cycle/i)).not.toBeInTheDocument();
      // Named in the top-of-page disclosure with the other failed reads.
      expect(screen.getByText(/Partial campaign data unavailable/i)).toBeInTheDocument();
    });
  });

  /**
   * ONE GUIDED PUBLISH FLOW, NEAR THE TOP.
   *
   * Publishing used to be three forms with three save buttons at the bottom of
   * a ~20-section console: a planner who generated a link but never flipped the
   * status to Active shipped a URL that 404s for every resident. The flow is
   * driven by the SAME `getPublicPortalReadiness` the portal gate reads, so
   * these tests vary the campaign row and assert the steps follow it.
   */
  describe("the guided publish flow", () => {
    function campaignRow(overrides: Record<string, unknown> = {}) {
      return {
        id: "50000000-0000-4000-8000-000000000001",
        workspace_id: "50000000-0000-4000-8000-000000000002",
        project_id: "project-1",
        rtp_cycle_id: null,
        rtp_cycle_chapter_id: null,
        title: "Downtown listening campaign",
        summary: "Collect downtown safety feedback.",
        status: "active",
        engagement_type: "comment_collection",
        share_token: "share-token",
        public_description: null,
        allow_public_submissions: true,
        submissions_closed_at: null,
        created_at: "2026-03-01T00:00:00.000Z",
        updated_at: "2026-03-28T22:00:00.000Z",
        ...overrides,
      };
    }

    it("collapses to a live summary when the portal is already reachable", async () => {
      // The default fixture is active with a token → live.
      await renderPage({ tab: "setup" });

      const flow = screen.getByTestId("campaign-publish-flow");
      expect(within(flow).getByRole("heading", { name: /Live public page/i })).toBeInTheDocument();
      expect(within(flow).getByRole("link", { name: /Preview as a resident/i })).toHaveAttribute(
        "href",
        "/engagement/50000000-0000-4000-8000-000000000001/preview"
      );
      // No setup steps on a live campaign.
      expect(screen.queryByTestId("publish-step-share_token")).not.toBeInTheDocument();
    });

    it.each([
      ["live with comments paused", { submissions_closed_at: "2026-10-01T00:00:00Z" }, true],
      ["live and view only", { allow_public_submissions: false }, true],
      ["notice only", { status: "closed" }, false],
      ["draft with a link", { status: "draft" }, false],
      ["active without a link", { share_token: null }, false],
    ] as const)("shows the missing accessibility contact reminder only on a reachable page (%s)", async (_, fields, reachable) => {
      campaignMaybeSingleMock.mockResolvedValueOnce({ data: campaignRow(fields), error: null });
      await renderPage({ tab: "setup" });
      expect(screen.queryByText(/no way to ask for another one/i) !== null).toBe(reachable);
    });

    it("tells the survey results which saved definition is the one in use", async () => {
      // Without it no result card can say it is an earlier form of a question,
      // and cards fall back to the order answers arrived in.
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({ configuration_version_id: "50000000-0000-4000-8000-0000000000c1" }),
        error: null,
      });

      await renderPage();

      expect(aggregateCampaignSurveySpy).toHaveBeenLastCalledWith(
        expect.anything(),
        "50000000-0000-4000-8000-000000000001",
        "50000000-0000-4000-8000-0000000000c1"
      );
    });

    it("derives the setup steps from the campaign's real saved state", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({
          status: "draft",
          share_token: null,
          public_description: null,
          allow_public_submissions: false,
        }),
        error: null,
      });

      await renderPage();

      const flow = screen.getByTestId("campaign-publish-flow");
      // Five steps since 2026-08-15 — "where the resident map opens" joined the list.
      expect(within(flow).getByText(/0 of 5 steps complete/i)).toBeInTheDocument();
      expect(screen.getByTestId("publish-step-share_token")).toHaveAttribute("data-state", "todo");
      expect(screen.getByTestId("publish-step-active_status")).toHaveAttribute("data-state", "todo");
      expect(within(flow).getByRole("button", { name: /Generate link/i })).toBeInTheDocument();
      expect(within(flow).getByRole("button", { name: /Set to Active/i })).toBeInTheDocument();
      expect(within(flow).queryByRole("heading", { name: /Live public page/i })).not.toBeInTheDocument();
    });

    it("marks the steps the campaign has genuinely completed as done", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({
          status: "draft",
          public_description: "Tell us how the downtown corridor should change over the next decade.",
        }),
        error: null,
      });

      await renderPage();

      // Token saved + description long enough + submissions on = three done…
      expect(screen.getByTestId("publish-step-share_token")).toHaveAttribute("data-state", "done");
      expect(screen.getByTestId("publish-step-public_description")).toHaveAttribute("data-state", "done");
      expect(screen.getByTestId("publish-step-submission_mode")).toHaveAttribute("data-state", "done");
      // …and only the status flip is left.
      expect(screen.getByTestId("publish-step-active_status")).toHaveAttribute("data-state", "todo");
      expect(screen.getByText(/3 of 5 steps complete/i)).toBeInTheDocument();
    });

    it("reads the campaign-area advisory from the campaign's real place of record", async () => {
      campaignPlaceResult = {
        data: {
          place_source: "tigerweb",
          place_label: "Franklin County, Ohio",
          place_min_lon: -83.2,
          place_min_lat: 39.85,
          place_max_lon: -82.8,
          place_max_lat: 40.1,
        },
        error: null,
      };

      await renderPage({ tab: "setup" });

      expect(screen.getByTestId("publish-area-advisory")).toHaveTextContent(
        "The map opens on Franklin County, Ohio."
      );
      expect(screen.queryByText(/middle of the country/i)).not.toBeInTheDocument();
    });

    it("states the consequences of publishing without a campaign area", async () => {
      await renderPage({ tab: "setup" });

      const advisory = screen.getByTestId("publish-area-advisory");
      expect(advisory).toHaveTextContent(/No area is set/i);
      expect(advisory).toHaveTextContent(/middle of the country/i);
    });

    it("does not render a failed area read as a missing area", async () => {
      campaignPlaceResult = { data: null, error: { message: "statement timeout" } };

      await renderPage({ tab: "setup" });

      const advisory = screen.getByTestId("publish-area-advisory");
      expect(advisory).toHaveTextContent(/could not be read/i);
      expect(advisory).toHaveTextContent(/failed read, not a missing area/i);
      expect(screen.queryByText(/middle of the country/i)).not.toBeInTheDocument();
    });

    it("counts the linked project's area as where the map opens, as the resident map does", async () => {
      // A draft, so the full checklist renders. The campaign has no area of
      // its own; the project's searched county frames the resident map.
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({ status: "draft", share_token: null, allow_public_submissions: false }),
        error: null,
      });
      projectPlaceResult = {
        data: {
          place_source: "tigerweb",
          place_kind: "county",
          place_ref: "06061",
          place_label: "Placer County, California",
          place_min_lon: -121.5,
          place_min_lat: 38.7,
          place_max_lon: -120.0,
          place_max_lat: 39.3,
        },
        error: null,
      };

      await renderPage({ tab: "setup" });

      const step = screen.getByTestId("publish-step-map_opens_somewhere");
      expect(step.closest("[data-testid='campaign-publish-flow']")).not.toBeNull();
      expect(step).toHaveAttribute("data-state", "done");
      expect(within(step).getByTestId("publish-area-advisory")).toHaveTextContent(
        "The map opens on the project's area, Placer County, California."
      );
      expect(screen.queryByText(/middle of the country/i)).not.toBeInTheDocument();
      expect(within(step).getByRole("button", { name: /Choose another area/i })).toBeVisible();
      // The old warning that sent a planner to the bottom of the page is gone.
      expect(screen.queryByText(/at the bottom of this page/i)).not.toBeInTheDocument();
    });

    it("offers the linked project's place in one click when that area cannot frame the map", async () => {
      // The project names a searched county but its extent is missing, so the
      // resident map cannot open on it and the step stays open.
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({ status: "draft", share_token: null, allow_public_submissions: false }),
        error: null,
      });
      projectPlaceResult = {
        data: {
          place_source: "tigerweb",
          place_kind: "county",
          place_ref: "06061",
          place_label: "Placer County, California",
          place_min_lon: null,
          place_min_lat: null,
          place_max_lon: null,
          place_max_lat: null,
        },
        error: null,
      };

      await renderPage({ tab: "setup" });

      const step = screen.getByTestId("publish-step-map_opens_somewhere");
      expect(step).toHaveAttribute("data-state", "todo");
      expect(
        within(step).getByRole("button", { name: "Use the project's area: Placer County, California" })
      ).toBeVisible();
    });

    it("counts a drawn project area too, and offers nothing to copy", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({ status: "draft", share_token: null }),
        error: null,
      });
      projectPlaceResult = {
        data: {
          place_source: "drawn",
          place_kind: null,
          place_ref: null,
          place_label: "Downtown loop",
          place_min_lon: -121.3,
          place_min_lat: 38.9,
          place_max_lon: -121.2,
          place_max_lat: 39.0,
        },
        error: null,
      };

      await renderPage({ tab: "setup" });

      const step = screen.getByTestId("publish-step-map_opens_somewhere");
      expect(step).toHaveAttribute("data-state", "done");
      expect(within(step).getByTestId("publish-area-advisory")).toHaveTextContent(
        "The map opens on the project's area, Downtown loop."
      );
      expect(within(step).queryByRole("button", { name: /Use the project's area/i })).not.toBeInTheDocument();
      expect(within(step).getByRole("button", { name: /Choose another area/i })).toBeVisible();
    });

    it("counts the workspace home area, which the resident map falls back to after the project's", async () => {
      // No campaign area, no project area: the resident map opens on the
      // workspace home, so the step must not say a pin lands in the middle of
      // the country.
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({ status: "draft", share_token: null, allow_public_submissions: false }),
        error: null,
      });
      workspaceHomeRow = {
        home_geography_source: "tigerweb",
        home_geography_kind: "county",
        home_geography_ref: "06057",
        home_geography_label: "Nevada County, California",
        home_country_code: "US",
        home_subdivision_code: "US-CA",
        home_min_lon: -121.28,
        home_min_lat: 39.0,
        home_max_lon: -120.0,
        home_max_lat: 39.53,
        home_geography_set_at: "2026-09-01T00:00:00.000Z",
      };

      await renderPage({ tab: "setup" });

      const step = screen.getByTestId("publish-step-map_opens_somewhere");
      expect(step).toHaveAttribute("data-state", "done");
      expect(within(step).getByTestId("publish-area-advisory")).toHaveTextContent(
        "The map opens on the workspace's home area, Nevada County, California."
      );
      expect(screen.queryByText(/middle of the country/i)).not.toBeInTheDocument();
      expect(within(step).getByRole("button", { name: /Choose another area/i })).toBeVisible();
    });

    it("names a past participation end date in the workspace's own calendar", async () => {
      for (const [timeZone, named] of [
        ["America/Los_Angeles", "Oct 10, 2026, 7:30 PM PDT"],
        ["Pacific/Auckland", "Oct 11, 2026, 3:30 PM GMT+13"],
      ] as const) {
        campaignMaybeSingleMock.mockResolvedValueOnce({
          data: campaignRow({
            status: "active",
            share_token: "share-token",
            allow_public_submissions: true,
            submissions_closed_at: null,
            participation_ends_at: "2026-10-11T02:30:00+00:00",
          }),
          error: null,
        });
        workspaceCalendarRow = { time_zone: timeZone, home_country_code: "US" };

        await renderPage({ tab: "setup" });

        const flow = screen.getByTestId("campaign-publish-flow");
        expect(flow).toHaveTextContent(`Comments are closed because the participation period ended on ${named}.`);
        expect(flow).not.toHaveTextContent(/accepting submissions/i);
        // The header link and the share controls name dates in the same zone.
        expect(screen.getByTestId("engagement-public-link-compact")).toHaveAttribute("data-time-zone", timeZone);
        expect(screen.getByTestId("engagement-share-controls")).toHaveAttribute("data-time-zone", timeZone);
        // The participation date inputs read and write the same zone.
        expect(screen.getByTestId("engagement-campaign-controls")).toHaveAttribute("data-time-zone", timeZone);
        expect(screen.getByTestId("engagement-campaign-controls")).toHaveAttribute(
          "data-time-zone-source",
          "workspace_setting"
        );
        cleanup();
      }
    });

    it("puts the comments switch inside the checklist", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({ status: "draft", allow_public_submissions: false }),
        error: null,
      });

      await renderPage({ tab: "setup" });

      const step = screen.getByTestId("publish-step-submission_mode");
      expect(within(step).getByRole("checkbox", { name: /Accept comments from residents/i })).toBeVisible();
    });

    it("offers a preview as a resident as its own step, before going live", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: campaignRow({ status: "draft" }),
        error: null,
      });

      await renderPage({ tab: "setup" });

      const preview = screen.getByTestId("publish-step-preview");
      expect(within(preview).getByRole("link", { name: /Preview as a resident/i })).toHaveAttribute(
        "href",
        "/engagement/50000000-0000-4000-8000-000000000001/preview"
      );
      expect(
        preview.compareDocumentPosition(screen.getByTestId("publish-step-active_status")) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });
  });

  /**
   * MODERATION HONESTY. A live portal shows approved comments only, so a live
   * campaign with a filling queue and nothing approved reads to residents as a
   * consultation nobody answered. The console must say so — and must not say
   * so out of a failed read, a dead portal, or a queue that has published work.
   */
  describe("the moderation honesty banner", () => {
    const BANNER_PATTERN = /waiting for review\. Residents currently see none of them/i;

    function pendingItem(id: string, status = "pending") {
      return {
        id,
        campaign_id: "50000000-0000-4000-8000-000000000001",
        category_id: null,
        title: null,
        body: `Comment ${id}`,
        submitted_by: "Resident",
        status,
        source_type: "public_comment",
        moderation_notes: null,
        latitude: null,
        longitude: null,
        metadata_json: {},
        created_at: "2026-03-28T20:00:00.000Z",
        updated_at: "2026-03-28T21:30:00.000Z",
      };
    }

    it("appears when the campaign is live with submissions waiting and none published", async () => {
      itemsOrderMock.mockResolvedValueOnce({
        data: [pendingItem("item-1"), pendingItem("item-2", "flagged")],
        error: null,
      });

      await renderPage();

      const banner = screen.getByTestId("moderation-honesty-banner");
      expect(banner).toHaveTextContent("Comments awaiting review");
      expect(banner).toHaveTextContent(/2 comments are waiting for review/);
      expect(banner).toHaveTextContent(/Residents currently see none of them/);
      // A live campaign opens on Responses, where the queue already is.
      expect(within(banner).queryByRole("link", { name: "Review comments" })).toBeNull();
    });

    it("links to the Responses tab from a tab that does not hold the queue", async () => {
      itemsOrderMock.mockResolvedValueOnce({ data: [pendingItem("item-1")], error: null });

      await renderPage({ tab: "record", crashRadius: "400" });

      const banner = screen.getByTestId("moderation-honesty-banner");
      expect(banner).toHaveTextContent(/1 comment is waiting for review/);
      // The rest of the address is kept, as the tab strip keeps it.
      expect(within(banner).getByRole("link", { name: "Review comments" })).toHaveAttribute(
        "href",
        "/engagement/50000000-0000-4000-8000-000000000001?tab=responses&crashRadius=400"
      );
    });

    it("uses the singular for a single waiting comment", async () => {
      itemsOrderMock.mockResolvedValueOnce({ data: [pendingItem("item-1")], error: null });

      await renderPage();

      expect(screen.getByTestId("moderation-honesty-banner")).toHaveTextContent(
        /1 comment is waiting for review/
      );
    });

    /*
      The banner counts comments. It called them "submissions", so with 2
      comments and 45 survey responses waiting it said "2 submissions" above a
      Review queue of 47.
    */
    it("counts comments and calls them comments when survey responses wait too", async () => {
      itemsOrderMock.mockResolvedValueOnce({
        data: [pendingItem("item-1"), pendingItem("item-2")],
        error: null,
      });
      surveyWaitingStandIn.value = { data: null, count: 45, error: null };

      await renderPage();

      const banner = screen.getByTestId("moderation-honesty-banner");
      expect(banner).toHaveTextContent(/2 comments are waiting for review/);
      expect(banner).not.toHaveTextContent(/submission/i);
      const card = screen.getByText("Review queue").closest(".module-summary-card") as HTMLElement;
      expect(card.querySelector(".module-summary-value")).toHaveTextContent("47");
    });

    it("does not appear when the portal is not publicly reachable", async () => {
      campaignMaybeSingleMock.mockResolvedValueOnce({
        data: {
          id: "50000000-0000-4000-8000-000000000001",
          workspace_id: "50000000-0000-4000-8000-000000000002",
          project_id: "project-1",
          rtp_cycle_id: null,
          rtp_cycle_chapter_id: null,
          title: "Downtown listening campaign",
          summary: "Collect downtown safety feedback.",
          status: "draft",
          engagement_type: "comment_collection",
          share_token: "share-token",
          public_description: null,
          allow_public_submissions: true,
          submissions_closed_at: null,
          created_at: "2026-03-01T00:00:00.000Z",
          updated_at: "2026-03-28T22:00:00.000Z",
        },
        error: null,
      });
      itemsOrderMock.mockResolvedValueOnce({ data: [pendingItem("item-1")], error: null });

      await renderPage();

      expect(screen.queryByTestId("moderation-honesty-banner")).not.toBeInTheDocument();
      expect(screen.queryByText(BANNER_PATTERN)).not.toBeInTheDocument();
    });

    it("does not appear once something is published for residents to see", async () => {
      // The default items fixture holds one APPROVED item; add a pending one.
      itemsOrderMock.mockResolvedValueOnce({
        data: [
          pendingItem("item-1"),
          { ...pendingItem("item-2"), status: "approved" },
        ],
        error: null,
      });

      await renderPage();

      expect(screen.queryByTestId("moderation-honesty-banner")).not.toBeInTheDocument();
    });

    it("does not appear when the queue is empty", async () => {
      // Default fixture: one approved item, nothing pending.
      await renderPage();

      expect(screen.queryByTestId("moderation-honesty-banner")).not.toBeInTheDocument();
    });

    /**
     * MUTATION HONESTY (2026-08-10): removing the page's explicit
     * `!itemsUnreadable` guard did NOT fail this test, because a failed items
     * read already yields an empty list and therefore a zero queue count — the
     * `awaitingReviewCount > 0` clause catches it coincidentally. The explicit
     * guard is a second line of defense for a future where the counts stop
     * travelling with the read result. What this test DOES pin down is the
     * user-visible behaviour: no banner may render out of a failed read,
     * whichever clause enforces it (verified: deleting BOTH clauses fails it).
     */
    it("is withheld when the comments could not be read — a failed read licenses no count", async () => {
      itemsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "statement timeout" } });

      await renderPage();

      expect(screen.queryByTestId("moderation-honesty-banner")).not.toBeInTheDocument();
      expect(screen.queryByText(BANNER_PATTERN)).not.toBeInTheDocument();
    });
  });

  /**
   * THE CONSOLE ORDER IS THE WORKFLOW ORDER, AND NOTHING WENT MISSING.
   *
   * The reorder moved the setup surfaces (publish flow, survey builder,
   * close-the-loop) and the moderation surfaces above the analysis panels,
   * which are computed over responses that do not exist until the campaign is
   * live and answered. A reorder is exactly the kind of change that silently
   * drops a section, so this asserts every key section is still mounted AND
   * that the order holds.
   */
  describe("console section order", () => {
    function assertPrecedes(earlier: Element, later: Element) {
      // DOCUMENT_POSITION_FOLLOWING: `later` comes after `earlier` in the DOM.
      expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    /** The open panel an element was rendered in, by its tab key. */
    function panelOf(element: Element) {
      return element.closest("[data-page-tab-panel]")?.getAttribute("data-page-tab-panel");
    }

    /** The tab strip's link for a tab, which every tab renders. */
    function tabLink(tab: CampaignTab) {
      const link = screen.getByTestId("page-tabs-nav").querySelector(`[data-page-tab="${tab}"]`);
      expect(link).not.toBeNull();
      return link!;
    }

    it("keeps every key section mounted after the reorder", async () => {
      await renderTabAfresh("setup");
      // Setup surfaces.
      expect(screen.getByTestId("campaign-publish-flow")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: /Survey and form questions/i })).toBeInTheDocument();
      expect(screen.getByText(/RTP attachment/)).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Comment categories" })).toBeInTheDocument();
      // Portal surfaces and intake.
      expect(screen.getByText(/Project map layers/i)).toBeInTheDocument();
      expect(screen.getByText(/Comments from other channels/i)).toBeInTheDocument();
      expect(screen.getByText(/^Alternative participation methods$/i)).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: /Public page translations/i })
      ).toBeInTheDocument();
      // Settings, public access and adding a comment by hand.
      expect(screen.getByTestId("engagement-campaign-controls")).toBeInTheDocument();
      expect(screen.getByTestId("engagement-share-controls")).toBeInTheDocument();
      expect(screen.getByTestId("engagement-item-composer")).toBeInTheDocument();

      await renderTabAfresh("responses");
      // Moderation, and reporting back on what was heard.
      expect(screen.getByTestId("engagement-bulk-moderation")).toBeInTheDocument();
      expect(screen.getByTestId("engagement-item-registry")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: /^Staff responses$/i })).toBeInTheDocument();

      await renderTabAfresh("analysis");
      // Analysis.
      expect(screen.getByText(/Source and geography breakdown/i)).toBeInTheDocument();
      expect(screen.getByTestId("synthesis-source-scope")).toBeInTheDocument();
      expect(screen.getByTestId("representativeness-panel")).toBeInTheDocument();

      await renderTabAfresh("record");
      // Full-width readiness/report sections.
      expect(screen.getByText(/Handoff checks/i)).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Linked reports" })).toBeInTheDocument();
    });

    /*
     * The two order tests below compared DOM positions in one render when every
     * tab was in the document. With only the open tab rendered, the sections being
     * compared are never in the same render, so the order is now the order of
     * their TABS: each section is pinned to its tab's open panel, and the tab
     * links are compared in the strip.
     */
    it("says the survey questions could not be loaded instead of offering an empty builder", async () => {
      // An empty builder over a failed read invites staff to write the survey again.
      surveyBuilderReadError = { message: "statement timeout" };
      try {
        await renderTabAfresh("setup");
        expect(screen.getByText("Survey questions could not be loaded")).toBeInTheDocument();
        expect(screen.queryByText("No questions yet. Add your first below.")).toBeNull();
        expect(screen.queryByRole("button", { name: /add question/i })).toBeNull();
      } finally {
        surveyBuilderReadError = null;
      }
    });

    it("puts the publish flow and the survey builder above the analysis panels", async () => {
      await renderTabAfresh("analysis");
      expect(panelOf(screen.getByTestId("synthesis-source-scope"))).toBe("analysis");

      await renderTabAfresh("setup");
      expect(panelOf(screen.getByTestId("campaign-publish-flow"))).toBe("setup");
      expect(panelOf(screen.getByRole("heading", { name: /Survey and form questions/i }))).toBe("setup");
      assertPrecedes(tabLink("setup"), tabLink("analysis"));
    });

    /*
      THE SETUP TAB IN TWO GROUPS. The two-month review (October 12, 2026)
      found twelve sections on Setup with the map area and public access last,
      and the report-back builder placed before any comment existed. These pin
      what a planner sees before opening anything: the "Publication setup"
      group, in order, and an Advanced group that is closed but still holds
      every other capability. Visibility is jsdom's reading of a closed
      <details>, so a group rendered open fails here.
    */
    it("shows only what a first public page needs, in working order, before Advanced", async () => {
      const existing = await campaignMaybeSingleMock();
      await renderTabAfresh("setup", () =>
        campaignMaybeSingleMock.mockResolvedValueOnce({ ...existing, data: { ...existing.data, status: "draft" } })
      );

      const before = screen.getByRole("region", { name: "Publication setup" });
      const flow = within(before).getByTestId("campaign-publish-flow");
      const categories = within(before).getByRole("heading", { name: "Comment categories" });
      const questions = within(before).getByRole("heading", { name: /Survey and form questions/i });
      // Categories before the questions that use them.
      assertPrecedes(flow, categories);
      assertPrecedes(categories, questions);
      for (const element of [flow, categories, questions]) expect(element).toBeVisible();

      const advanced = screen.getByTestId("setup-advanced");
      expect(advanced.tagName).toBe("DETAILS");
      expect(advanced).not.toHaveAttribute("open");
      assertPrecedes(before, advanced);
      expect(within(advanced).getByText(/^Additional campaign settings$/)).toBeVisible();
    });

    it("keeps every other Setup capability in the closed Advanced group", async () => {
      await renderTabAfresh("setup");
      const advanced = screen.getByTestId("setup-advanced");

      for (const content of [
        within(advanced).getByText(/Project map layers/i),
        within(advanced).getByRole("heading", { name: /Public page translations/i }),
        within(advanced).getByText(/Comments from other channels/i),
        within(advanced).getByText(/^Alternative participation methods$/i),
        within(advanced).getByText(/RTP attachment/),
        within(advanced).getByTestId("engagement-campaign-controls"),
        within(advanced).getByTestId("engagement-share-controls"),
        within(advanced).getByTestId("engagement-item-composer"),
      ]) {
        expect(content).not.toBeVisible();
      }
      // None of it leaked into the open group, which a live page names for
      // what it is rather than "Publication setup".
      expect(within(screen.getByRole("region", { name: "Public page setup" })).queryByTestId("engagement-share-controls")).toBeNull();
    });

    it("moves the report-back builder off Setup and onto Responses", async () => {
      await renderTabAfresh("setup");
      expect(screen.queryByRole("heading", { name: /^Staff responses$/i })).not.toBeInTheDocument();

      await renderTabAfresh("responses");
      const reportBack = screen.getByRole("heading", { name: /^Staff responses$/i });
      expect(panelOf(reportBack)).toBe("responses");
      // After the comments it answers.
      assertPrecedes(screen.getByTestId("engagement-item-registry"), reportBack);
    });

    it("names the tab strip and the categories without builder notes", async () => {
      await renderTabAfresh("setup");
      expect(screen.getByRole("navigation", { name: "Campaign sections" })).toBeInTheDocument();
      expect(screen.queryByText(/Category Registry/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/intentionally light/i)).not.toBeInTheDocument();
    });

    it("keeps moderation above the analysis panels in the working column", async () => {
      await renderTabAfresh("analysis");
      expect(panelOf(screen.getByTestId("synthesis-source-scope"))).toBe("analysis");

      await renderTabAfresh("responses");
      expect(panelOf(screen.getByTestId("engagement-bulk-moderation"))).toBe("responses");
      expect(panelOf(screen.getByTestId("engagement-item-registry"))).toBe("responses");
      assertPrecedes(tabLink("responses"), tabLink("analysis"));
    });
  });

  /**
   * A read-only member's write would be refused 403 by every campaign route, so
   * the console offers them none of those controls. Each row uses the same
   * check its route makes: engagement.write for setup and responses,
   * reports.write for packets.
   */
  describe("write controls follow the member's role", () => {
    const WORKSPACE = "50000000-0000-4000-8000-000000000002";
    function asRole(role: string) {
      membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: WORKSPACE, role }, error: null });
    }

    it.each([
      ["viewer", false],
      ["member", true],
    ])("on setup a %s gets publishing, survey, offline and settings controls: %s", async (role, offered) => {
      asRole(role);
      await renderPage({ tab: "setup" });

      expect(screen.queryAllByTestId("campaign-publish-flow")).toHaveLength(offered ? 1 : 0);
      // A viewer reads the questions and cannot add one.
      expect(screen.getByText("Survey and form questions")).toBeInTheDocument();
      expect(screen.queryAllByRole("button", { name: "Add question" })).toHaveLength(offered ? 1 : 0);
      expect(screen.queryAllByText("Offline comments")).toHaveLength(offered ? 1 : 0);
      expect(screen.queryAllByTestId("engagement-campaign-controls")).toHaveLength(offered ? 1 : 0);
      expect(screen.queryAllByText("Your role has read-only access.")).toHaveLength(offered ? 0 : 1);
    });

    it("says the role could not be read, and offers no controls", async () => {
      membershipMaybeSingleMock.mockResolvedValue({ data: null, error: { message: "timeout" } });
      await renderPage({ tab: "setup" });

      expect(screen.getByText(/could not read your role in this workspace/)).toBeInTheDocument();
      expect(screen.queryByTestId("campaign-publish-flow")).not.toBeInTheDocument();
      expect(screen.queryByText("Your role has read-only access.")).not.toBeInTheDocument();
    });

    it.each([
      ["viewer", false],
      ["member", true],
    ])("on responses a %s can add a staff response: %s", async (role, offered) => {
      asRole(role);
      await renderPage({ tab: "responses" });

      expect(screen.queryAllByRole("button", { name: /add entry/i })).toHaveLength(offered ? 1 : 0);
      expect(screen.queryAllByText("Your role has read-only access.")).toHaveLength(offered ? 0 : 1);
    });

    it.each([
      ["viewer", false],
      ["member", true],
    ])("on the record a %s is offered packet creation: %s", async (role, offered) => {
      asRole(role);
      await renderPage({ tab: "record" });

      expect(screen.queryAllByTestId("engagement-report-create-button")).toHaveLength(offered ? 1 : 0);
    });
  });
});
