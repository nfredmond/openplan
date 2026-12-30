/**
 * THE DRAFT PLAN ITSELF, READ BY A MEMBER OF THE PUBLIC.
 *
 * Its sibling `/plan/[shareToken]` answers "what are you funding and why".
 * This page answers the question a public-review notice actually asks a
 * resident to answer: *here is the document — tell us what you think of it.*
 * So it renders the chapter narrative in reading order, the financial element
 * beside it, and the project lists the narrative refers to.
 *
 * FIVE RULES THIS PAGE IS BUILT AROUND, each because the reader is a member of
 * the public and has no way to tell a broken query from an empty plan:
 *
 *  1. A READ THAT FAILED MAY NOT RENDER AS AN ABSENCE. Every read is bound,
 *     checked into `ReadFailureLog`, and disclosed. `reads.describe()` only —
 *     never `reads.messages()`, which is the database's own words and belongs
 *     in operator surfaces, not on a page a resident reads.
 *  2. A FAILED GATE READ IS NOT A MISSING PLAN. A wrong, revoked, or switched-
 *     off token is a genuine absence and still 404s. A read that FAILED tells
 *     us nothing about whether the plan exists, so it gets a shell that denies
 *     the inference rather than a 404 that asserts it.
 *  3. THE FISCAL VERDICT IS SUPPRESSED WHOLESALE IF ANY OF ITS INPUTS FAILED.
 *     `buildRtpFiscalConstraint` is honest about missing DATA but cannot know a
 *     READ failed: a failed project-link read looks exactly like a plan with no
 *     constrained projects, which computes to zero cost against real revenue
 *     and publishes "fiscally constrained" — the single figure a funder
 *     verifies — on the strength of a dropped column. So the verdict is not
 *     computed at all unless the links, the bands and the ledger all loaded.
 *  4. THE REVIEW WINDOW IS STATED, NEVER IMPLIED. A resident must not have to
 *     guess whether a comment would count. And the window NEVER blocks reading
 *     the document: a closed review is a reason to say so, not to hide the plan.
 *  5. THE SHARE TOKEN IS THE CREDENTIAL, so `robots: { index: false, follow:
 *     false }` rides on BOTH metadata branches. An indexed token-bearing URL
 *     hands anyone who searches a link the agency chose to give to specific
 *     people.
 *
 * WHY THIS DOES NOT REUSE `RtpProgrammeLists`. Its props do not fit, and the
 * misfit is not cosmetic. It requires a `funding` block per project (pipeline
 * status, committed dollars, still-to-raise) sourced from
 * `project_funding_profiles` — the agency's internal grant-seeking posture,
 * which is not the public's business and would need a read this page has no
 * reason to make — and it renders each project as a `<Link>` into
 * `/projects/{id}`, an authenticated route a resident cannot open. So the lists
 * here are a read-only summary. It deliberately does NOT re-derive subtotals:
 * per-period money comes from the fiscal engine, computed once, rather than a
 * second arithmetic over the same rows that could quietly disagree with it.
 */
import { PerformanceResultTable } from "@/components/rtp/performance-result-table";
import { measureDecimal, resultNumber, resultTables } from "@/lib/rtp/performance-results";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { readEveryPageAsResult, type PagedReadPage } from "@/lib/supabase/paged-read";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { formatRecordedMoment, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
import { readPendingSchemaMissingColumn } from "@/lib/supabase/pending-schema";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { renderChapterMarkdownToHtml } from "@/lib/markdown/render";
import { parseOptionalAmount } from "@/lib/money/optional-amount";
import {
  formatRtpCycleStatusLabel,
  formatRtpPortfolioRoleLabel,
} from "@/lib/rtp/catalog";
import {
  buildRtpPlanFiscalConstraint,
  describeRtpFiscalConstraint,
  RTP_FINANCIAL_ELEMENT_UNPUBLISHED,
  rtpFinancialElementIsUnpublished,
  rtpFiscalVerdictLabel,
  type RtpFiscalConstraintSummary,
} from "@/lib/rtp/fiscal-constraint";
import {
  loadRtpFinancialElement, readPerformanceResults,
  type RtpFinancialElementSupabaseLike, type RtpPerformanceMeasureView,
} from "@/lib/rtp/financial-element-queries";
import {
  indexTranscriptions,
  loadRtpTranscriptionProvenance,
  type LoadedTranscription,
  type RtpTranscriptionSupabaseLike,
} from "@/lib/rtp/extraction/provenance-queries";
import { ExtractionProvenanceCitation } from "@/components/rtp/extraction-provenance-chip";
import { RtpFinancialTable } from "@/components/rtp/rtp-financial-table";
import { formatMoney } from "@/lib/money/format";
import { keepLinksInsideWorkspace } from "@/lib/rtp/link-workspace-scope";
import {
  loadPublicCommentLinks,
  type PublicCommentLink,
  type PublicCommentLinkSupabaseLike,
} from "@/lib/engagement/public-comment-link";
import {
  isSettledPlanStatus,
  publicPlanInvitesComments,
  publicReviewWindowState,
  type PublicReviewWindowState,
} from "@/lib/rtp/public-review-window";

/**
 * The columns the gate needs. `workspace_id` scopes the project-link read; the
 * rest are rendered below.
 */
const CYCLE_COLUMNS =
  "id, workspace_id, title, status, geography_label, horizon_start_year, horizon_end_year, summary, " +
  "public_review_open_at, public_review_close_at, financial_basis_year, annual_inflation_rate";

/**
 * The same projection MINUS the two columns migration 20260805000003 adds.
 *
 * BOTH SIDES OF A DEPLOY/MIGRATE WINDOW MUST DEGRADE, and this is the read
 * where the asymmetry would hurt most. Every other read on this page fails
 * softly on a deployment that has not migrated yet — the bands, the ledger and
 * the measures each disclose themselves and the fiscal summary is suppressed —
 * but the CYCLE read is the gate, so one unknown column would take the entire
 * public draft down during a review period. Falling back to the pre-migration
 * projection keeps the document, the review window and the project lists
 * readable, and the money simply reports an unstated base year, which is what
 * the fiscal engine already says when it does not know one.
 */
const CYCLE_COLUMNS_BEFORE_FINANCIAL_ELEMENT =
  "id, workspace_id, title, status, geography_label, horizon_start_year, horizon_end_year, summary, " +
  "public_review_open_at, public_review_close_at";

/**
 * `guidance` is deliberately NOT selected. It is the editorial instruction an
 * agency writes to its own staff ("Assemble checklist, resolutions, comment-
 * response materials") and publishing it to residents would put internal
 * process notes inside the plan they are being asked to comment on.
 */
const CHAPTER_COLUMNS =
  "id, chapter_key, title, status, summary, content_markdown, sort_order";

/** `projects.workspace_id` is read so a project from another workspace can be dropped. */
const LINK_COLUMNS =
  "id, portfolio_role, priority_rationale, horizon_band_id, estimated_cost, cost_basis_year, " +
  "projects(id, workspace_id, name, summary)";

/**
 * A deadline stated in an unnamed time zone is a deadline a resident can miss.
 *
 * The server's zone is an accident of deployment and is invisible to the
 * reader, and no agency time zone is recorded anywhere in the schema — so
 * inventing one would be guessing at the very moment precision matters. UTC is
 * named explicitly instead: unambiguous, convertible by anyone, and identical
 * on every machine that renders this page.
 */
function formatInstant(value: string | null): string | null {
  return formatRecordedMoment(value, UTC_TIME_ZONE);
}

type FrozenMeasure = RtpPerformanceMeasureView & {
  // Null means no accepted citation. Older snapshots did not record this field.
  citation?: Omit<LoadedTranscription, "acceptedRowId" | "targetKind"> | null;
};

type CycleRow = {
  id: string;
  workspace_id: string;
  title: string;
  status: string;
  geography_label: string | null;
  horizon_start_year: number | null;
  horizon_end_year: number | null;
  summary: string | null;
  public_review_open_at: string | null;
  public_review_close_at: string | null;
  performance_snapshot?: FrozenMeasure[] | string | null;
  financial_basis_year: number | null;
  annual_inflation_rate: number | string | null;
};

type ChapterRow = {
  id: string;
  chapter_key: string;
  title: string;
  status: string;
  summary: string | null;
  content_markdown: string | null;
  sort_order: number;
};

type ProjectRef = { id: string; workspace_id: string | null; name: string; summary: string | null };

type LinkRow = {
  id: string;
  portfolio_role: string;
  priority_rationale: string | null;
  horizon_band_id: string | null;
  estimated_cost: number | string | null;
  cost_basis_year: number | null;
  projects: ProjectRef | ProjectRef[] | null;
};

function normalizeProject(value: ProjectRef | ProjectRef[] | null): ProjectRef | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

// ---------------------------------------------------------------------------
// The plan's recorded status
// ---------------------------------------------------------------------------

/**
 * How the page names the plan, by the status staff recorded.
 *
 * The page repeats that status and never decides it. An adopted plan still
 * shared by link must not call itself a draft, and a status this page does not
 * know gets no qualifier at all rather than a guessed one.
 */
function describePlanStatus(status: string | null): {
  /** After "Regional Transportation Plan ·" and the plan title. Null when unknown. */
  qualifier: string | null;
  /** Inside the footer sentence: "a read-only public view of ...". */
  phrase: string;
  description: string;
  /** Adopted or archived: the comment period is over and the text is not a draft. */
  settled: boolean;
} {
  switch (status) {
    case "draft":
      return {
        qualifier: "Draft",
        phrase: "a draft plan",
        description: "A draft Regional Transportation Plan, published by the agency.",
        settled: false,
      };
    case "public_review":
      return {
        qualifier: "Draft for public review",
        phrase: "a draft plan",
        description: "The draft Regional Transportation Plan, published by the agency for public review.",
        settled: false,
      };
    case "adopted":
      return {
        qualifier: "Adopted plan",
        phrase: "an adopted plan",
        description: "An adopted Regional Transportation Plan, published by the agency.",
        settled: true,
      };
    case "archived":
      return {
        qualifier: "Archived plan",
        phrase: "an archived plan",
        description: "An archived Regional Transportation Plan, published by the agency.",
        settled: true,
      };
    default:
      return {
        qualifier: null,
        phrase: "a plan",
        description: "A Regional Transportation Plan, published by the agency.",
        settled: false,
      };
  }
}

/** The plan was not read, so its status is unknown and no qualifier is claimed. */
const PLAN_KIND = "Regional Transportation Plan";

// ---------------------------------------------------------------------------
// The public-review window
// ---------------------------------------------------------------------------

/**
 * NOTHING IN THIS SECTION IS EXPORTED, and that is a Next.js constraint rather
 * than a preference: a page module may only export the fields the App Router
 * recognises, so a named export here fails `next build` with "is not a valid
 * Page export field". The window logic is therefore proven through the rendered
 * page — which is where it has to be right anyway.
 *
 * The decision itself (open, not yet open, closed, not scheduled) lives in
 * `src/lib/rtp/public-review-window.ts`, because the staff plan page asks the
 * same question. Only the sentences are here.
 */
interface PublicReviewWindowDisclosure {
  state: PublicReviewWindowState;
  headline: string;
  detail: string;
  /**
   * Set when the agency's recorded STATUS and its recorded DATES disagree. Not
   * resolved by precedence, on purpose: picking a winner would publish one of
   * two contradictory facts as though it were the truth, and neither is
   * knowable from here.
   */
  conflict: string | null;
}

/**
 * Whether a comment submitted right now would land inside the review period.
 *
 * Pure, and takes `now` as an argument, so the awkward cases — the day before
 * it opens, the hour after it closes, a plan adopted while its window still
 * reads open — are exercisable directly rather than by moving a clock.
 *
 * `not_scheduled` is a first-class answer for the same reason `not_determined`
 * is one in the fiscal engine: an agency that has published a draft without
 * recording its window has told the reader nothing about the deadline, and
 * "closed" would be a confident wrong answer to the one question this section
 * exists to settle.
 */
function describePublicReviewWindow({
  status,
  openAt,
  closeAt,
  now,
}: {
  status: string | null;
  openAt: string | null;
  closeAt: string | null;
  now: Date;
}): PublicReviewWindowDisclosure {
  const opensLabel = formatInstant(openAt);
  const closesLabel = formatInstant(closeAt);

  const state = publicReviewWindowState({ openAt, closeAt, now });

  const settled = isSettledPlanStatus(status);
  const conflict =
    settled && state === "open"
      ? "The agency has recorded this plan as adopted or archived, but the review dates on record say the comment period is still open. These two facts disagree. Contact the agency before relying on either."
      : status === "public_review" && state === "closed"
        ? "The agency has recorded this plan as being in public review, but the review dates on record have passed. These two facts disagree. Contact the agency before relying on either."
        : null;

  if (status === "draft" && state === "open") {
    return {
      state: "not_yet_open",
      headline: "This plan is still a draft",
      detail: "The planned review dates have started, but the agency has not opened public review.",
      conflict: null,
    };
  }

  if (state === "not_scheduled") {
    return {
      state,
      headline: "No public review dates have been published for this plan",
      detail:
        "The agency has not recorded when comments on this draft open or close, so this page cannot tell you whether a comment submitted now would be counted. Ask the agency that published this plan before relying on a deadline.",
      conflict,
    };
  }

  if (state === "not_yet_open") {
    return {
      state,
      headline: "Public review has not opened yet",
      detail: `${
        opensLabel ? `Comments open ${opensLabel}` : "Comments are not open yet"
      }${closesLabel ? ` and close ${closesLabel}` : ""}. You can read the whole draft now; a comment submitted before the period opens may not be counted.`,
      conflict,
    };
  }

  if (state === "closed") {
    return {
      state,
      headline: "Public review has closed",
      detail: `${
        closesLabel ? `The comment period closed ${closesLabel}` : "The comment period has closed"
      }. The draft is still shown in full, but a comment submitted now would arrive after the deadline and may not be counted.`,
      conflict,
    };
  }

  return {
    state,
    headline: "Public review is open",
    detail: `${opensLabel ? `Comments opened ${opensLabel}` : "Comments are open"}${
      closesLabel
        ? ` and close ${closesLabel}.`
        : ". No closing date has been published, so ask the agency how long the period will run."
    }`,
    conflict,
  };
}

// ---------------------------------------------------------------------------
// Small presentational pieces
// ---------------------------------------------------------------------------

/**
 * THE READING-SURFACE RULE, on the longest thing a resident reads here.
 *
 * This is a draft plan open for public comment: people print it, mark it up and
 * bring it to a hearing. So it is typeset rather than laid out — one prose
 * column at 36rem, body at 17px/1.65, which puts each line between 62 and 78
 * characters. Measured in Chrome at 1600×900 on 2026-08-13 it ran a median 109
 * and a widest 127 characters per line, at 14px.
 *
 * Four heading steps, and no heading smaller than body text: the notice titles
 * on this page were 14px against 14px prose, so a warning's headline was the
 * same size as the sentence under it.
 *
 * The boxes that remain are the ones that earn it — a warning, the public
 * review window, the fiscal-constraint verdict. Every caveat keeps its own
 * words; only the column and the type changed around them.
 */
const PAGE_COLUMN = "mx-auto w-full max-w-[36rem] px-5 py-10 sm:py-14";
const PROSE = "text-reading leading-[1.65]";
const SECTION_HEADING = "min-w-0 break-words [overflow-wrap:anywhere] text-[1.5rem] font-semibold leading-snug tracking-tight text-foreground";
const ITEM_HEADING = "min-w-0 break-words [overflow-wrap:anywhere] text-[1.25rem] font-semibold leading-snug tracking-tight text-foreground";
const NOTICE_HEADING = "min-w-0 break-words [overflow-wrap:anywhere] text-reading font-semibold leading-snug";
const COMMENT_LINK = "font-semibold text-foreground underline underline-offset-4";
const COMMENT_SCOPE = "block text-[0.95rem] text-muted-foreground";

function Notice({
  tone,
  title,
  headingLevel = 2,
  children,
}: {
  tone: "warning" | "neutral";
  title?: string;
  headingLevel?: 2 | 3;
  children: React.ReactNode;
}) {
  const className =
    tone === "warning"
      ? "rounded-lg border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/30"
      : "rounded-lg border border-border bg-muted/30 p-4";
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const textClassName =
    tone === "warning"
      ? `${PROSE} text-amber-900/90 dark:text-amber-200/90`
      : `${PROSE} text-muted-foreground`;

  return (
    <section role="status" className={className}>
      {title ? (
        <Heading
          className={
            tone === "warning"
              ? `${NOTICE_HEADING} text-amber-900 dark:text-amber-200`
              : `${NOTICE_HEADING} text-foreground`
          }
        >
          {title}
        </Heading>
      ) : null}
      <div className={`${title ? "mt-2 " : ""}${textClassName} space-y-2`}>{children}</div>
    </section>
  );
}

/**
 * A measure's value is NOT money and must not go through `parseOptionalAmount`:
 * that helper treats a negative as a data-entry error and returns null, which is
 * right for a cost and wrong for a target like "change in transit travel time".
 * Zero is a real measurement here, not an absence.
 */
function formatMeasureValue(value: number | string | null, unit: string | null): string {
  const decimal = measureDecimal(value);
  if (decimal === null) return "Not recorded";
  const formatted = resultNumber(decimal);
  return unit?.trim() ? `${formatted} ${unit.trim()}` : formatted;
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

const NO_INDEX = { index: false, follow: false } as const;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shareToken: string }>;
}): Promise<Metadata> {
  const { shareToken } = await params;

  // Both branches carry `robots`. The share token IS the credential, so an
  // indexed token-bearing URL publishes a link the agency handed to specific
  // people — and the NOT-FOUND branch matters just as much as the found one,
  // because a crawler that reaches a revoked token still records the URL.
  if (!shareToken || shareToken.length < 8) {
    return { title: PLAN_KIND, robots: NO_INDEX };
  }

  const supabase = createServiceRoleClient();
  const cycleResult = await supabase
    .from("rtp_cycles")
    .select("title, status")
    .eq("public_share_token", shareToken)
    .eq("public_share_enabled", true)
    .maybeSingle();

  if (cycleResult.error) {
    return { title: PLAN_KIND, robots: NO_INDEX };
  }

  const cycle = cycleResult.data as { title: string; status: string | null } | null;
  if (!cycle) {
    return { title: PLAN_KIND, robots: NO_INDEX };
  }

  const planStatus = describePlanStatus(cycle.status);
  return {
    title: planStatus.qualifier ? `${cycle.title} · ${planStatus.qualifier}` : cycle.title,
    description: planStatus.description,
    robots: NO_INDEX,
  };
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

export default async function PublicRtpDocumentPage({
  params,
}: {
  params: Promise<{ shareToken: string }>;
}) {
  const { shareToken } = await params;
  if (!shareToken || shareToken.length < 8) {
    notFound();
  }

  const supabase = createServiceRoleClient();
  const reads = new ReadFailureLog();

  // THESE TWO `.eq()`s ARE THE ACCESS CONTROL, not a refinement of a query.
  // This is the service-role client, so RLS enforces nothing here: the token
  // filter is what makes the page about THIS plan, and `public_share_enabled`
  // is what makes unpublishing work at all. The same pair rides on the
  // pre-migration retry below and on `generateMetadata`, and all three — plus
  // the `rtp_cycle_id` scope on every child read — are asserted by name in
  // `public-rtp-document-page.test.tsx` ("the filters are the access control"),
  // because a mocked client answers with the fixture whatever it was filtered
  // on and no render assertion can see a filter go missing.
  const wideCycleResult = await supabase
    .from("rtp_cycles")
    // A reopened legacy plan has JSON null. Only SQL NULL can mean an open draft.
    .select(CYCLE_COLUMNS + ", performance_snapshot::text")
    .eq("public_share_token", shareToken)
    .eq("public_share_enabled", true)
    .maybeSingle();

  // A RETRY, NOT A SWALLOW. The narrower read runs only when the failure is a
  // migration this deployment has not applied; every other failure keeps the
  // ORIGINAL result — error and all — which is what gets checked below.
  const error = wideCycleResult.error;
  const missing = readPendingSchemaMissingColumn(error?.message, "rtp_cycles");
  // A cache outage is not evidence that the plan predates frozen targets.
  const legacyColumn = (error?.code == null || error.code === "42703" || error.code === "PGRST204")
    && (missing === "performance_snapshot" || missing === "financial_basis_year" || missing === "annual_inflation_rate");
  const cycleResult = legacyColumn
    ? await supabase
        .from("rtp_cycles")
        .select(missing === "performance_snapshot" ? CYCLE_COLUMNS : CYCLE_COLUMNS_BEFORE_FINANCIAL_ELEMENT)
        .eq("public_share_token", shareToken)
        .eq("public_share_enabled", true)
        .maybeSingle()
    : wideCycleResult;

  // "This plan does not exist" and "this plan could not be read" are DIFFERENT
  // FACTS, and a 404 states the first one. Answering 404 over a dropped column
  // tells a resident that an agency's published draft is gone.
  if (reads.check("this plan", cycleResult)) {
    return (
      <article className={PAGE_COLUMN}>
        <header className="border-b border-border pb-6">
          <p className="text-xs font-semibold text-muted-foreground">{PLAN_KIND}</p>
          <h1 className="min-w-0 break-words [overflow-wrap:anywhere] mt-2 text-[2rem] font-semibold leading-tight tracking-tight text-foreground sm:text-[2.35rem]">
            Plan unavailable
          </h1>
        </header>
        {/*
          The database's own message is deliberately NOT rendered. That is
          operator detail; a resident needs the fact that the page failed,
          stated so it cannot be mistaken for the draft being withdrawn.
        */}
        <div className="mt-6">
          <Notice tone="warning">
            <p>
              Something went wrong reading this plan, so none of it is shown. This is a problem
              loading the page. It does not mean the plan is missing, unpublished, or withdrawn,
              and it does not mean the public review period has ended.
            </p>
            <p>Please try again shortly, or contact the agency that published this plan.</p>
          </Notice>
        </div>
      </article>
    );
  }

  const cycleData = cycleResult.data as CycleRow | null;
  if (!cycleData) {
    notFound();
  }
  const cycle = cycleData;

  const [chaptersResult, linksResult] = await Promise.all([
    supabase
      .from("rtp_cycle_chapters")
      .select(CHAPTER_COLUMNS)
      .eq("rtp_cycle_id", cycle.id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    // Scoped to the cycle's workspace as well as its id: the database does not
    // yet refuse a link row whose workspace differs from its cycle's
    // (KI-2026-11-02-053), and the sibling summary page has carried this scope
    // since 2026-08-16.
    readEveryPageAsResult<LinkRow>(
      (from, to) =>
        supabase
          .from("project_rtp_cycle_links")
          .select(LINK_COLUMNS)
          .eq("rtp_cycle_id", cycle.id)
          .eq("workspace_id", cycle.workspace_id)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to) as unknown as PromiseLike<PagedReadPage<LinkRow>>,
      "the plan's project list has more rows than could be read"
    ),
  ]);

  const chaptersFailed = reads.check("the chapters of this plan", chaptersResult);
  const chapters = (chaptersResult.data ?? []) as ChapterRow[];
  const linksFailed = reads.check("the projects in this plan", linksResult);
  // A link this workspace made to another workspace's project is dropped here,
  // so that project's name, summary and cost are neither published nor counted.
  const links = keepLinksInsideWorkspace(
    linksResult.data ?? [],
    cycle.workspace_id
  ).rows;

  // The shared loader, not a private copy of the same three reads — the export,
  // the board packet and this page must not drift in how they map a NUMERIC
  // that PostgREST returns as a string, or in treating an absent cost as absent.
  const snapshot: FrozenMeasure[] | null | undefined = typeof cycle.performance_snapshot === "string"
    ? JSON.parse(cycle.performance_snapshot) : cycle.performance_snapshot;
  const historicalTargetsUnavailable = !snapshot && (
    cycle.status === "adopted" || cycle.status === "archived" || cycle.performance_snapshot != null
  );
  const financial = await loadRtpFinancialElement(
    supabase as unknown as RtpFinancialElementSupabaseLike,
    cycle.id,
    historicalTargetsUnavailable ? [] : snapshot
  );
  const published = financial.measures.some((m) => m.targetValue != null)
    ? await readPerformanceResults(supabase, cycle.workspace_id, [cycle.id], "public") : null;
  const bandsFailed = reads.check("the funding periods for this plan", financial.results.bands);
  const ledgerFailed = reads.check(
    "the revenue and cost assumptions for this plan",
    financial.results.lines
  );
  const measuresFailed = reads.check(
    "the performance measures for this plan",
    financial.results.measures
  );

  /*
    WHICH PUBLISHED FIGURES WERE COPIED OUT OF THE PLAN DOCUMENT, and from which
    page. Nathaniel's Q2 decision, 2026-08-11: provenance EVERYWHERE, including
    the public plan page — a resident reading a baseline is owed the page it was
    read off, in the agency's own document, quoted.

    Read separately from the financial element for the reason the loader's own
    header gives: naming a not-yet-migrated column in those shared projections
    would take this whole page's financial element down across a deploy window.
    A failure HERE costs the citations and nothing else, and it is disclosed —
    a missing chip is indistinguishable from a figure the agency typed, so
    swallowing this error would silently delete a disclosure the agency made.
  */
  const transcriptionProvenance = await loadRtpTranscriptionProvenance(
    supabase as unknown as RtpTranscriptionSupabaseLike,
    cycle.id
  );
  reads.check(
    "the pages this plan's figures were copied from",
    transcriptionProvenance.results.candidates
  );
  reads.check(
    "the documents this plan's figures were copied from",
    transcriptionProvenance.results.runs
  );

  // Row id -> its citation. The comparison behind this is the same one the
  // review screen uses, so a figure the agency revised after copying says so on
  // the published page instead of citing a page that no longer matches it.
  const recorded = {
    lines: financial.lines,
    measures: financial.measures,
    bands: financial.bands,
    programmedProjects: links.map((link) => ({
      id: link.id,
      projectId: normalizeProject(link.projects)?.id ?? link.id,
      projectName: normalizeProject(link.projects)?.name ?? null,
      horizonBandId: link.horizon_band_id,
      portfolioRole: link.portfolio_role,
      estimatedCost: link.estimated_cost,
      costBasisYear: link.cost_basis_year,
    })),
    cycle: { id: cycle.id, financialBasisYear: cycle.financial_basis_year ?? null },
  };
  // The project list remains current. A closed measure and its citation must
  // come from the same copy, even after reopening or replacing the source.
  const projectCitations = indexTranscriptions(
    transcriptionProvenance.transcriptions.filter((entry) => entry.targetKind === "programmed_project"),
    recorded
  );
  const measureCitations = indexTranscriptions(
    snapshot
      ? snapshot.flatMap(({ id, citation }) => citation
          ? [{ ...citation, acceptedRowId: id, targetKind: "performance_measure" }]
          : [])
      : transcriptionProvenance.transcriptions.filter((entry) => entry.targetKind === "performance_measure"),
    recorded
  );

  /*
    RULE 3, IN ONE LINE. The fiscal engine is scrupulous about missing DATA and
    blind to a failed READ: an empty project-link array from a broken query is
    indistinguishable, to it, from a plan that programmes nothing — which
    computes to zero cost against real revenue and publishes "Fiscally
    constrained" on a public page. So the verdict is not computed unless every
    input loaded.
  */
  const fiscalReadable = !linksFailed && !bandsFailed && !ledgerFailed;
  const fiscal: RtpFiscalConstraintSummary | null = fiscalReadable
    ? buildRtpPlanFiscalConstraint(cycle, financial, links.map((link) => ({
        linkId: link.id,
        projectId: normalizeProject(link.projects)?.id ?? link.id,
        projectName: normalizeProject(link.projects)?.name ?? null,
        portfolioRole: link.portfolio_role,
        horizonBandId: link.horizon_band_id,
        estimatedCost: link.estimated_cost,
        costBasisYear: link.cost_basis_year,
      })))
    : null;

  /*
    Projects grouped by funding period. A project in no period is
    not hidden — it gets its own group, because a plan that programmes a cost
    against no period is something a reviewer should be able to see.

    UNLESS THE PERIODS THEMSELVES COULD NOT BE READ, which is the case this
    guards. Grouping against an empty band list resolves every project to "No
    period assigned" — a specific claim about the plan, made on the strength of
    a failed query, about projects whose period is recorded perfectly well. So a
    failed band read produces ONE ungrouped list that says why it is ungrouped.
  */
  const bandOrder = financial.bands.map((band) => band.id);
  const groups: Array<{ key: string; label: string | null; years: string | null; links: LinkRow[] }> =
    bandsFailed
      ? links.length > 0
        ? [{ key: "__periods_unreadable__", label: null, years: null, links }]
        : []
      : [
          ...financial.bands.map((band) => ({
            key: band.id,
            label: band.label as string | null,
            years: `${band.startYear}–${band.endYear}` as string | null,
            links: links.filter((link) => link.horizon_band_id === band.id),
          })),
          {
            key: "__unassigned__",
            label: "No period assigned" as string | null,
            years: null as string | null,
            links: links.filter(
              (link) => !link.horizon_band_id || !bandOrder.includes(link.horizon_band_id)
            ),
          },
        ].filter((group) => group.links.length > 0);

  const planStatus = describePlanStatus(cycle.status);
  const now = new Date();
  const reviewWindow = describePublicReviewWindow({
    status: cycle.status,
    openAt: cycle.public_review_open_at,
    closeAt: cycle.public_review_close_at,
    now,
  });

  /*
    WHERE TO SEND A COMMENT. Read only while this page says review is open, so
    no other state can show a link, and judged at the same instant as the
    window. The helper returns only campaigns of this plan, in this plan's
    workspace, whose public page takes comments right now. A failed read is
    disclosed like every other one: no link here does not mean there is none.
  */
  const commentLinksRead =
    publicPlanInvitesComments({
      status: cycle.status,
      openAt: cycle.public_review_open_at,
      closeAt: cycle.public_review_close_at,
      now,
    })
      ? await loadPublicCommentLinks(supabase as unknown as PublicCommentLinkSupabaseLike, {
          cycleId: cycle.id,
          workspaceId: cycle.workspace_id,
          now,
        })
      : null;
  const commentLinksFailed = commentLinksRead
    ? reads.check("the comment page for this plan", commentLinksRead.result)
    : false;
  const commentLinks = commentLinksRead?.links ?? [];

  /*
    WHAT A COMMENT WILL BE FILED AGAINST. Staff may aim a campaign at one
    chapter, and its comments are then recorded against that chapter, so such a
    campaign is never offered as the place to comment on the whole plan. The
    chapter is named from the chapters this page already read for this plan. A
    chapter that is not among them, or a chapter read that failed, leaves the
    scope stated without a name.
  */
  const chapterTitles = new Map(chapters.map((chapter) => [chapter.id, chapter.title?.trim() ?? ""]));
  const commentChapterTitle = (link: PublicCommentLink) =>
    (link.chapterId ? chapterTitles.get(link.chapterId) : null) || null;
  const anyChapterComment = commentLinks.some((link) => link.chapterId);
  const soleCommentLink = commentLinks.length === 1 ? commentLinks[0] : null;
  const soleChapterTitle = soleCommentLink ? commentChapterTitle(soleCommentLink) : null;

  const reviewClosedLabel =
    planStatus.settled && reviewWindow.state === "closed"
      ? formatInstant(cycle.public_review_close_at)
      : null;

  const horizon =
    typeof cycle.horizon_start_year === "number" && typeof cycle.horizon_end_year === "number"
      ? `${cycle.horizon_start_year}–${cycle.horizon_end_year}`
      : null;

  const anyAssumedExpenditureYear =
    fiscal?.dollarBasis === "year_of_expenditure" && fiscal.bands.some((band) => band.expenditureYearAssumed);

  return (
    <article className={PAGE_COLUMN}>
      <header className="border-b border-border pb-6">
        <p className="text-xs font-semibold text-muted-foreground">
          {planStatus.qualifier ? `${PLAN_KIND} · ${planStatus.qualifier}` : PLAN_KIND}
        </p>
        <h1 className="min-w-0 break-words [overflow-wrap:anywhere] mt-2 text-[2rem] font-semibold leading-tight tracking-tight text-foreground sm:text-[2.35rem]">{cycle.title}</h1>
        <p className="mt-2 text-[0.95rem] text-muted-foreground">
          {formatRtpCycleStatusLabel(cycle.status)}
          {cycle.geography_label ? ` · ${cycle.geography_label}` : ""}
          {horizon ? ` · Horizon ${horizon}` : ""}
        </p>
        {cycle.summary?.trim() ? (
          <p className={`mt-4 ${PROSE} text-foreground/90`}>{cycle.summary}</p>
        ) : null}
        <p className={`mt-4 ${PROSE}`}>
          <Link href={`/plan/${shareToken}`} className="underline underline-offset-4">
            Project funding priorities
          </Link>
        </p>
      </header>

      {/*
        Disclosed to the reader, not merely logged — and `describe()` only. The
        database's own message is operator detail, and this page is public.
      */}
      {reads.any ? (
        <div className="mt-6">
          <Notice tone="warning" title="Partial plan data unavailable">
            <p>{reads.describe()}</p>
            <p>Please check back, or contact the agency that published this plan.</p>
          </Notice>
        </div>
      ) : null}

      {/*
        RULE 4. Stated plainly, and never a reason to hide the document.

        An adopted or archived plan gets no review box: every sentence in it
        speaks of a draft and of comments that may still count. It gets one
        line, and only when the recorded close date has passed. A close date
        still ahead is the record conflict below, not a closed review.
      */}
      {planStatus.settled ? (
        reviewClosedLabel || reviewWindow.conflict ? (
          <section id="public-review" className="mt-6">
            {reviewClosedLabel ? (
              <p className="text-[0.95rem] text-muted-foreground">
                Public review closed {reviewClosedLabel}
              </p>
            ) : null}
            {reviewWindow.conflict ? (
              <div className={reviewClosedLabel ? "mt-2" : undefined}>
                <Notice tone="warning" title="Public review record conflict">
                  <p>{reviewWindow.conflict}</p>
                </Notice>
              </div>
            ) : null}
          </section>
        ) : null
      ) : (
        <section id="public-review" className="mt-6">
          <div
            className={
              reviewWindow.state === "open"
                ? "rounded-lg border border-emerald-300/50 bg-emerald-50/50 p-4 dark:border-emerald-900/40 dark:bg-emerald-950/20"
                : "rounded-lg border border-border bg-muted/30 p-4"
            }
          >
            <h2 className={`${NOTICE_HEADING} text-foreground`}>Public review period</h2>
            <p className={`mt-2 ${PROSE} text-foreground`}>{reviewWindow.headline}</p>
            <p className={`mt-2 ${PROSE} text-muted-foreground`}>{reviewWindow.detail}</p>
            {soleCommentLink && (!soleCommentLink.chapterId || soleChapterTitle) ? (
              <p className={`mt-3 min-w-0 break-words [overflow-wrap:anywhere] ${PROSE}`}>
                <Link href={soleCommentLink.path} className={COMMENT_LINK}>
                  {soleChapterTitle ? `Comment on ${soleChapterTitle}` : "Send a comment"}
                </Link>
                {soleChapterTitle ? <span className={COMMENT_SCOPE}>About one chapter</span> : null}
              </p>
            ) : commentLinks.length > 0 ? (
              <div className={`mt-3 ${PROSE}`}>
                <p className="font-semibold text-foreground">Send a comment</p>
                <ul className="mt-1 space-y-1">
                  {commentLinks.map((link) => {
                    const chapterTitle = commentChapterTitle(link);
                    const scope = link.chapterId
                      ? chapterTitle
                        ? `About one chapter: ${chapterTitle}`
                        : "About one chapter"
                      : anyChapterComment
                        ? "About the whole plan"
                        : null;
                    return (
                      <li key={link.path} className="min-w-0 break-words [overflow-wrap:anywhere]">
                        <Link href={link.path} className={COMMENT_LINK}>
                          {link.title}
                        </Link>
                        {scope ? <span className={COMMENT_SCOPE}>{scope}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : commentLinksFailed ? (
              <p className={`mt-3 ${PROSE} text-muted-foreground`}>
                The comment page could not be loaded. Try again shortly.
              </p>
            ) : commentLinksRead ? (
              // Review is open and nothing is taking comments right now. That
              // is all that was checked: a comment page may exist and be
              // view-only or not open yet, so this does not say there is none.
              <p className={`mt-3 ${PROSE} text-foreground`}>
                This plan is not taking comments online right now. To comment, contact the agency that published it.
              </p>
            ) : null}
            <p className="mt-3 text-[0.95rem] text-muted-foreground">
              The whole draft is readable below whether or not the comment period is open.
            </p>
          </div>
          {reviewWindow.conflict ? (
            <div className="mt-2">
              <Notice tone="warning" headingLevel={3} title="Public review record conflict">
                <p>{reviewWindow.conflict}</p>
              </Notice>
            </div>
          ) : null}
        </section>
      )}

      {/* --- Financial element ------------------------------------------- */}
      <section id="financial-element" className="mt-14">
        <h2 className={SECTION_HEADING}>Financial element</h2>
        <p className={`mt-3 ${PROSE} text-muted-foreground`}>
          What the plan expects to receive, what it expects to spend, and whether the two meet.
        </p>

        {fiscal === null ? (
          <div className="mt-3">
            <Notice tone="warning" headingLevel={3} title="Financial summary unavailable">
              <p>
                Part of the financial record could not be read, so no funding total or comparison of
                costs and revenue is shown. A total calculated from a partial read could report this plan as
                affordable when it is not, which is worse than showing nothing.
              </p>
              <p>This is not a finding that the plan has no revenue, no costs, or no funding periods.</p>
            </Notice>
          </div>
        ) : rtpFinancialElementIsUnpublished(fiscal) ? (
          // No periods and no projects. One plain line, not a verdict box about
          // a comparison nobody has set up, and never the planner's instructions.
          <p className={`mt-4 ${PROSE} text-muted-foreground`}>{RTP_FINANCIAL_ELEMENT_UNPUBLISHED}</p>
        ) : (
          <>
            <div className="mt-3 rounded-lg border border-border bg-background/60 p-4">
              <p className={`${NOTICE_HEADING} text-foreground`}>
                {rtpFiscalVerdictLabel(fiscal)}
              </p>
              {/*
                The engine's own sentence, not a re-worded one. It carries the
                dollar basis with the number — constant dollars presented as
                year-of-expenditure is the misstatement 23 CFR 450.324(f)(11)(iv)
                is about — and on `not_determined` it names every reason, in the
                engine's words for a resident: what is missing, never what a
                planner should do about it.
              */}
              <p className={`mt-2 ${PROSE} text-muted-foreground`}>
                {describeRtpFiscalConstraint(fiscal, { audience: "public" })}
              </p>
              <p className={`mt-3 text-[0.95rem] leading-[1.6] text-muted-foreground`}>
                {fiscal.constrainedProjectCount === 1
                  ? "1 project is in the constrained program"
                  : `${fiscal.constrainedProjectCount} projects are in the constrained program`}
                {fiscal.illustrativeProjectCount > 0
                  ? `, and ${fiscal.illustrativeProjectCount} ${
                      fiscal.illustrativeProjectCount === 1 ? "is" : "are"
                    } on the illustrative list (projects the agency would build if more funding became available, which are outside the constrained program by regulation)`
                  : ""}
                .
              </p>
            </div>

            {/* Eight columns need 72rem, so on a desktop the table leaves the
                33.5rem text column by half the difference on each side. */}
            <div className="xl:-mx-[19.25rem]">
              <RtpFinancialTable bands={fiscal.bands} audience="public" />
            </div>

            <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted-foreground">
              These funding figures do not establish legal compliance or authorize spending.
            </p>

            {anyAssumedExpenditureYear ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Where the agency did not record the year a period&apos;s money is expected to be
                spent, the midpoint of the period was assumed.
              </p>
            ) : null}
          </>
        )}
      </section>

      {/* --- Performance measures ---------------------------------------- */}
      <section id="performance-measures" className="mt-14">
        <h2 className={SECTION_HEADING}>Performance measures</h2>
        <p className={`mt-3 ${PROSE} text-muted-foreground`}>
          What the agency will measure to tell whether this plan worked.
        </p>
        {historicalTargetsUnavailable ? (
          <div className="mt-3">
            <Notice tone="warning">
              <p>Historical performance targets are unavailable for this plan. Current monitoring figures are omitted.</p>
            </Notice>
          </div>
        ) : measuresFailed ? (
          <div className="mt-3">
            <Notice tone="warning">
              <p>
                The performance measures could not be read, so none are shown. This does not mean
                the plan has none.
              </p>
            </Notice>
          </div>
        ) : financial.measures.length === 0 ? (
          <p className={`mt-4 ${PROSE} text-muted-foreground`}>
            No performance measures have been published for this plan yet.
          </p>
        ) : (
          <ul className="mt-6 border-t border-border/70">
            {financial.measures.map((measure) => (
              <li key={measure.id} className="border-b border-border/70 pb-5 pt-6">
                <h3 className={ITEM_HEADING}>{measure.label}</h3>
                <p className={`mt-2 ${PROSE} text-muted-foreground`}>
                  Baseline: {formatMeasureValue(measure.baselineValue, measure.unit)}
                  {measure.baselineYear ? ` (${measure.baselineYear})` : ""} · Target:{" "}
                  {formatMeasureValue(measure.targetValue, measure.unit)}
                  {measure.targetYear ? ` (${measure.targetYear})` : ""}
                </p>
                {measure.targetValue != null && published && (published.error ?
                  <p role="alert">Performance results could not be loaded. Reload to try again.</p> :
                  resultTables((published.data ?? []).filter((row) => row.measure_id === measure.id && row.own_plan)).map(({ id, years }) => (
                    <PerformanceResultTable key={id} label="Performance results" years={years} />
                  ))
                )}
                {measure.dataSource?.trim() ? (
                  <p className="mt-2 text-[0.95rem] text-muted-foreground">Source: {measure.dataSource}</p>
                ) : null}
                {measure.notes?.trim() ? (
                  <p className={`mt-2 ${PROSE} text-muted-foreground`}>{measure.notes}</p>
                ) : null}
                {/*
                  WHERE THIS BASELINE CAME FROM. A measure copied out of the
                  agency's own adopted document names it, names the page, and
                  prints the sentence — a resident cannot open the document, so
                  the quote on the page IS the check available to them. A
                  measure somebody typed shows nothing at all, which is the
                  truth about it.
                */}
                {snapshot && !("citation" in measure) ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    The plan history does not show whether this measure had a citation.
                  </p>
                ) : (
                  <ExtractionProvenanceCitation
                    record={measureCitations.get(measure.id)}
                    audience="public"
                    className="mt-2"
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* --- Project lists ------------------------------------------------ */}
      <section id="project-lists" className="mt-14">
        <h2 className={SECTION_HEADING}>Project lists</h2>
        <p className={`mt-3 ${PROSE} text-muted-foreground`}>
          The projects linked to this plan, grouped by funding period. Money totals for each
          period are in the financial element above.
        </p>

        {linksFailed ? (
          <div className="mt-3">
            <Notice tone="warning">
              <p>
                The project lists could not be read, so they are not shown. This does not mean the
                plan has no projects.
              </p>
            </Notice>
          </div>
        ) : groups.length === 0 ? (
          <p className={`mt-4 ${PROSE} text-muted-foreground`}>
            No projects have been published for this plan yet.
          </p>
        ) : (
          <div className="mt-3 space-y-5">
            {groups.map((group) => (
              <section key={group.key}>
                {group.label === null ? (
                  <p className={`${PROSE} text-muted-foreground`}>
                    The funding periods for this plan could not be read, so these projects are
                    listed without a period. This does not mean they have none.
                  </p>
                ) : (
                  <h3 className={SECTION_HEADING}>
                    {group.label}
                    {group.years ? (
                      <span className="ml-1.5 font-normal text-muted-foreground">{group.years}</span>
                    ) : null}
                  </h3>
                )}
                <ul className="mt-4 border-t border-border/70">
                  {group.links.map((link) => {
                    const project = normalizeProject(link.projects);
                    // Absent is NOT zero. A cost that was never entered reads as
                    // unpriced here and blocks the fiscal determination above.
                    const cost = parseOptionalAmount(link.estimated_cost);
                    return (
                      <li key={link.id} className="border-b border-border/70 pb-5 pt-6">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h4 className={ITEM_HEADING}>
                            {project?.name ?? "Project"}
                          </h4>
                          <p className={`${PROSE} tabular-nums`}>
                            {cost === null ? (
                              <span className="text-muted-foreground">No cost recorded</span>
                            ) : (
                              <>
                                {formatMoney(cost, { precision: "auto" })}
                                {link.cost_basis_year ? (
                                  <span className="ml-1 text-xs text-muted-foreground">
                                    ({link.cost_basis_year} dollars)
                                  </span>
                                ) : null}
                              </>
                            )}
                          </p>
                        </div>
                        <p className="mt-2 text-[0.95rem] font-medium text-muted-foreground">
                          {formatRtpPortfolioRoleLabel(link.portfolio_role)}
                        </p>
                        <p className={`mt-3 ${PROSE} text-muted-foreground`}>
                          {link.priority_rationale?.trim() ||
                            project?.summary?.trim() ||
                            "No description has been published for this project yet."}
                        </p>
                        <ExtractionProvenanceCitation
                          record={projectCitations.get(link.id)}
                          audience="public"
                          className="mt-2"
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </section>

      {/* --- The document itself ------------------------------------------ */}
      <section id="chapters" className="mt-14">
        <h2 className={SECTION_HEADING}>Plan chapters</h2>

        {/*
          Chapters have no empty state of their own — they simply stop
          rendering — so a failed read would otherwise produce a plan document
          with no text in it at all, which is the most convincing false thing
          this page can say.
        */}
        {chaptersFailed ? (
          <div className="mt-3">
            <Notice tone="warning" headingLevel={3} title="Chapters unavailable">
              <p>
                No chapter text is shown below because the chapters could not be loaded, not
                because the plan has none. What you can see on this page is incomplete in a way
                nobody can currently describe, so please do not treat it as the whole plan.
              </p>
            </Notice>
          </div>
        ) : chapters.length === 0 ? (
          <p className={`mt-4 ${PROSE} text-muted-foreground`}>
            No chapters have been published for this plan yet.
          </p>
        ) : (
          <>
            <nav aria-label="Contents" className="mt-6">
              <h3 className={`${NOTICE_HEADING} text-foreground`}>Contents</h3>
              <ol className="mt-3 space-y-2 text-[0.95rem]">
                {chapters.map((chapter, index) => (
                  <li key={chapter.id}>
                    <a
                      href={`#${slugify(chapter.chapter_key || chapter.title)}`}
                      className="underline underline-offset-4"
                    >
                      {index + 1}. {chapter.title}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>

            <div className="mt-10 space-y-12">
              {chapters.map((chapter, index) => (
                <section key={chapter.id} id={slugify(chapter.chapter_key || chapter.title)}>
                  <p className="text-xs font-semibold text-muted-foreground">
                    Chapter {index + 1}
                  </p>
                  <h3 className={`mt-3 ${SECTION_HEADING}`}>{chapter.title}</h3>
                  {/*
                    A reviewer must be able to tell a chapter that is still being
                    written from a finished one. The agency's own checklist words
                    (its status names, and which chapters are required) stay out.
                  */}
                  {!planStatus.settled && (chapter.status === "not_started" || chapter.status === "in_progress") ? (
                    <p className="mt-2 text-[0.95rem] text-muted-foreground">Still being written</p>
                  ) : null}

                  {chapter.content_markdown?.trim() ? (
                    // Sanitised by `renderChapterMarkdownToHtml`, which strips
                    // script/style/iframe/object/embed/link blocks, escapes raw
                    // HTML to text, and refuses any link or image protocol
                    // outside http/https/mailto/tel. Never hand it raw markdown.
                    <div
                      className={`chapter-markdown mt-6 ${PROSE} text-foreground/90`}
                      dangerouslySetInnerHTML={{
                        __html: renderChapterMarkdownToHtml(chapter.content_markdown, 3),
                      }}
                    />
                  ) : (
                    <div className="mt-6 space-y-3">
                      {chapter.summary?.trim() ? (
                        <p className={`${PROSE} whitespace-pre-wrap text-muted-foreground`}>
                          {chapter.summary}
                        </p>
                      ) : null}
                      <p className={`${PROSE} text-muted-foreground`}>
                        {planStatus.settled
                          ? "No text has been published for this chapter."
                          : "No draft text has been published for this chapter yet."}
                      </p>
                    </div>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </section>

      <footer className="mt-16 border-t border-border pt-5 text-[0.95rem] leading-[1.6] text-muted-foreground">
        <p>
          This is a read-only public view of {planStatus.phrase}, published by the agency that
          wrote it. Costs and revenue are the agency&apos;s own recorded figures; where a figure has not been
          entered it is shown as not recorded rather than as zero. The adopted plan document
          remains the official record.
        </p>
      </footer>
    </article>
  );
}
