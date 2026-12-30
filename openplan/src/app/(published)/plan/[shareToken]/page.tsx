import { currentModelResultRows } from "@/lib/models/attempt-output-read";
import { notFound } from "next/navigation";
import { readEveryPageAsResult, readEveryPageByIds } from "@/lib/supabase/paged-read";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { formatRtpPortfolioRoleLabel } from "@/lib/rtp/catalog";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { RtpCycleProjectMap } from "@/components/rtp/rtp-cycle-project-map";
import { MAP_FEATURE_LAYER_LIMIT } from "@/lib/cartographic/layer-disclosure";
import {
  buildRtpCycleProjectFeatureCollection,
  RTP_CYCLE_PROJECT_MAP_COLUMNS,
  type RtpCycleProjectLinkRow,
} from "@/lib/cartographic/rtp-cycle-project-layer";
import {
  buildPortfolioPriorityNarrative,
  buildRtpPriorityRationale,
  compareRtpPriorityAssessments,
  priorityAssessmentLabel,
} from "@/lib/rtp/priority-scoring";
import { describeRtpPriorityFrameworkBinding } from "@/lib/rtp/priority-framework-binding";
import {
  loadRtpPriorityFrameworkBinding,
  type RtpPriorityFrameworkQuerySupabaseLike,
} from "@/lib/rtp/priority-framework-queries";
import {
  RTP_EVIDENCE_KPI_NAMES,
  formatRtpEvidenceRunDisclosureLine,
  formatRtpModelingEvidenceLine,
  loadRtpEvidenceRunDisclosures,
  rtpEvidenceRunWarnings,
  summarizeRtpModelingEvidence,
  type RtpEvidenceSupabaseLike,
  type RtpModelingEvidenceKpiRow,
} from "@/lib/rtp/modeling-evidence";
import { formatMoney } from "@/lib/money/format";
import { describePublicReviewWindow, isSettledPlanStatus } from "@/lib/rtp/public-review-window";
import { formatRtpCycleStatusLabel } from "@/lib/rtp/catalog";
import { formatRecordedMoment, loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { keepLinksInsideWorkspace } from "@/lib/rtp/link-workspace-scope";
import {
  awardLeftOutReason, awardMoneyCurrency, CURRENT_TERMS_SELECT, releasedAtCloseoutAside, releasedByCurrency, type ComparableAward,
} from "@/lib/grants/award-handoff";
import { awardLimitsBeforeReleaseText } from "@/lib/grants/award-currency";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { groupByCurrency } from "@/lib/money/currency-mix";

export const metadata = {
  title: "Project funding priorities · Regional Transportation Plan",
  description: "A public, read-only view of an RTP project portfolio: priorities, the reasons behind them, and the policy basis.",
  // The URL carries a credential — the share token IS the authorization. An
  // indexed token-bearing URL hands anyone who searches a link the agency
  // chose to give to specific people. The engagement portal has set this on
  // both its branches since it shipped; this page was missing it.
  robots: { index: false, follow: false },
};

/**
 * THE READING-SURFACE RULE, on the page a resident and a board member read.
 *
 * This page is printed and taken to meetings, so it is typeset: one prose
 * column at 36rem, body at 17px/1.65, which lands lines between 62 and 78
 * characters. Measured in Chrome at 1600×900 on 2026-08-13 it ran 127
 * characters per line at 14.7px — a wall of text with the agency's funding
 * decisions inside it.
 *
 * Four heading steps, none smaller than body. Every caveat on this page keeps
 * its own words; only the column and the type changed around them.
 */
const PAGE_COLUMN = "mx-auto w-full max-w-[36rem] px-5 py-10 sm:py-14";
const PROSE = "text-reading leading-[1.65]";
const SECTION_HEADING = "text-[1.5rem] font-semibold leading-snug tracking-tight text-foreground";
const ITEM_HEADING = "text-[1.25rem] font-semibold leading-snug tracking-tight text-foreground";
const NOTICE_HEADING = "text-reading font-semibold leading-snug";

type ProjectRef = { id: string; workspace_id: string | null; name: string; status: string | null; summary: string | null };

type LinkRow = {
  id: string;
  portfolio_role: string;
  priority_rationale: string | null;
  priority_scores: Record<string, number> | null;
  evidence_model_run_id: string | null;
  projects: ProjectRef | ProjectRef[] | null;
};

function normalizeProject(value: ProjectRef | ProjectRef[] | null): ProjectRef | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

export default async function PublicRtpWhyPage({ params }: { params: Promise<{ shareToken: string }> }) {
  const { shareToken } = await params;
  if (!shareToken || shareToken.length < 8) {
    notFound();
  }

  const supabase = createServiceRoleClient();

  // A read that failed may not be rendered as an answer — least of all here,
  // where the reader is a member of the public who has no way to tell an empty
  // plan from a broken query. Every read on this page keeps its `error`.
  const reads = new ReadFailureLog();

  const cycleResult = await supabase
    .from("rtp_cycles")
    // `workspace_id` is here so the page can resolve which jurisdiction's law
    // this plan may cite. Without it every reader was shown California
    // statutes, whatever state the agency is in.
    .select("id, workspace_id, title, status, geography_label, horizon_start_year, horizon_end_year, summary, public_review_open_at, public_review_close_at")
    .eq("public_share_token", shareToken)
    .eq("public_share_enabled", true)
    .maybeSingle();

  // "This plan does not exist" and "this plan could not be read" are DIFFERENT
  // FACTS, and a 404 states the first one. A token that is wrong, revoked, or
  // whose sharing was switched off is a genuine absence and still 404s. A read
  // that FAILED tells us nothing about whether the plan exists, so it may not
  // borrow that page: answering 404 over a dropped column or a policy change
  // tells a resident an agency's published plan is gone, which is the same
  // defect as telling them the agency funded nothing.
  if (reads.check("this plan", cycleResult)) {
    return (
      <main className={PAGE_COLUMN}>
        <header className="border-b border-border pb-6">
          <p className="text-xs font-semibold text-muted-foreground">
            Regional Transportation Plan · Public view
          </p>
          <h1 className="min-w-0 break-words [overflow-wrap:anywhere] mt-2 text-[2rem] font-semibold leading-tight tracking-tight text-foreground">
            Plan unavailable
          </h1>
        </header>
        {/*
          The database's own message is deliberately NOT rendered — that is
          operator detail, and this page is public. What a resident needs is
          the fact that the page failed to load, stated so that it cannot be
          mistaken for the plan being withdrawn or never published.
        */}
        <section
          role="status"
          className="mt-6 rounded-lg border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/30"
        >
          <p className={`${PROSE} text-amber-900/90 dark:text-amber-200/90`}>
            Something went wrong reading this plan, so none of it is shown. This is a problem loading
            the page. It does not mean the plan is missing, unpublished, or withdrawn.
          </p>
          <p className={`mt-2 ${PROSE} text-amber-900/90 dark:text-amber-200/90`}>
            Please try again shortly, or contact the agency that published this plan.
          </p>
        </section>
      </main>
    );
  }

  const cycleData = cycleResult.data;
  if (!cycleData) {
    notFound();
  }

  const cycle = cycleData as {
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
  };

  // On a service-role page the filters ARE the access control. The map read
  // below carries this same workspace scope; this list read shipped without it
  // (found 2026-08-16), so a link row inserted from another workspace against
  // this cycle's id would have published that workspace's project names and
  // award amounts on a resident-facing page. Same scope on both reads, always.
  const linksResult = await readEveryPageAsResult<LinkRow>(
    (from, to) =>
      supabase
        .from("project_rtp_cycle_links")
        .select("id, portfolio_role, priority_rationale, priority_scores, evidence_model_run_id, projects(id, workspace_id, name, status, summary)")
        .eq("rtp_cycle_id", cycle.id)
        .eq("workspace_id", cycle.workspace_id)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    "the plan's project list has more rows than could be read"
  );
  const linksFailed = reads.check("the projects in this plan", linksResult);

  // The same per-cycle project map the agency sees, built HERE with the page's
  // own service-role client because the members-only map route would answer a
  // resident 401. Same projection, same lib builder, so the two maps cannot
  // drift about one plan. The workspace filter is scoping the map to the
  // cycle's own workspace, exactly as the route does — a link row whose
  // workspace ever diverged from its cycle's must not be drawn on a public
  // page. Decision #1 (2026-08-03) asked for this map on the public review
  // surface; every property it exposes (name, role, cost) is already published
  // by the lists on this page and the document page.
  const mapLinksResult = await supabase
    .from("project_rtp_cycle_links")
    .select(RTP_CYCLE_PROJECT_MAP_COLUMNS, { count: "exact" })
    .eq("rtp_cycle_id", cycle.id)
    .eq("workspace_id", cycle.workspace_id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(MAP_FEATURE_LAYER_LIMIT);
  const mapFailed = reads.check("the project map", mapLinksResult);
  // The workspace filter on each read keeps a link forged against this cycle
  // off the page; it does not stop a link this workspace made to another
  // workspace's project, whose embed the service role returns in full. The
  // database does not refuse such a row yet (KI-2026-11-02-053), so both reads
  // drop it here, and the map's total stops counting it.
  const mapLinks = keepLinksInsideWorkspace(
    (mapLinksResult.data ?? []) as unknown as RtpCycleProjectLinkRow[],
    cycle.workspace_id
  );
  const mapCollection = mapFailed
    ? null
    : buildRtpCycleProjectFeatureCollection(
        mapLinks.rows,
        mapLinksResult.count == null ? null : Math.max(0, mapLinksResult.count - mapLinks.dropped)
      );

  const links = keepLinksInsideWorkspace(linksResult.data ?? [], cycle.workspace_id).rows;
  const evidenceRunIds = Array.from(
    new Set(links.map((link) => link.evidence_model_run_id).filter((id): id is string => Boolean(id))),
  );
  const linkedProjectIds = Array.from(
    new Set(links.map((link) => normalizeProject(link.projects)?.id).filter((id): id is string => Boolean(id))),
  );

  // Committed award dollars per project — operator-entered award records only,
  // so a project with none simply shows no funding line. Workspace-scoped like
  // every other read on this page: project ids arrive from the links read, and
  // an id list is not an authorization.
  const awardsResult = await readEveryPageByIds<ComparableAward & { project_id: string; title: string }>(
    linkedProjectIds,
    (ids, from, to) =>
      supabase
        .from("funding_awards")
        .select(`project_id, title, awarded_amount, currency_code, latest_handoff_revision_id, current_handoff_revision_id, spending_status, closure_basis, closure_released_amount, ${CURRENT_TERMS_SELECT}`)
        .in("project_id", ids)
        .eq("workspace_id", cycle.workspace_id)
        .order("id", { ascending: true })
        .range(from, to),
    "the plan's awards have more rows than could be read"
  );
  reads.check("committed funding for these projects", awardsResult);
  const awardsByProject = new Map<string, Array<ComparableAward & { title: string; currency: string }>>();
  for (const row of awardsResult.data ?? []) {
    // A rescinded award, or one whose current terms name no currency, is not committed money.
    const currency = awardMoneyCurrency(row);
    if (!Number.isFinite(Number(row.awarded_amount)) || !currency || awardLeftOutReason(row)) continue;
    const list = awardsByProject.get(row.project_id) ?? [];
    list.push({ ...row, currency });
    awardsByProject.set(row.project_id, list);
  }
  
  // Engine + status + claim tier travel with the title: a run's name alone
  // cannot tell a reader whether it is a calibrated run or a failed sketch.
  const [kpiResult, evidenceDisclosures] = await Promise.all([
    readEveryPageByIds<RtpModelingEvidenceKpiRow>(
      evidenceRunIds,
      (ids, from, to) =>
        supabase.from("model_run_kpis").select("id, run_id, attempt_id, kpi_name, value, geometry_ref").in("run_id", ids).in("kpi_name", [...RTP_EVIDENCE_KPI_NAMES])
          .order("id", { ascending: true })
          .range(from, to),
      "the model results behind this plan have more rows than could be read"
    ),
    loadRtpEvidenceRunDisclosures(supabase as unknown as RtpEvidenceSupabaseLike, evidenceRunIds),
  ]);

  const currentKpis = kpiResult.error ? { data: [], error: kpiResult.error }
    : await currentModelResultRows(supabase, cycle.workspace_id, evidenceRunIds, "kpi", kpiResult.data ?? [], true, RTP_EVIDENCE_KPI_NAMES);
  const kpiRows = currentKpis.data as RtpModelingEvidenceKpiRow[];
  // A failed KPI read must not publish "No VMT/GHG KPIs on this run" (or a
  // silent omission of attributed evidence) on a public page. The failure
  // travels into the evidence summary as its own state.
  const evidenceKpiReadFailed = Boolean(kpiResult.error || currentKpis.error);
  const runTitleById = evidenceDisclosures.titleByRunId;

  // The law this agency may cite comes from its own home geography. A failed
  // read yields an uncited binding, so the published narrative drops its
  // policy-basis clause instead of asserting another state's statutes to a
  // resident.
  const priorityFramework = await loadRtpPriorityFrameworkBinding(
    supabase as unknown as RtpPriorityFrameworkQuerySupabaseLike,
    cycle.workspace_id
  );
  reads.check("the policy basis for this plan", priorityFramework.result);
  const priorityFrameworkDisclosure = describeRtpPriorityFrameworkBinding(priorityFramework.binding);

  const portfolio = buildPortfolioPriorityNarrative(
    links.map((link) => link.priority_scores ?? {}),
    priorityFramework.binding.criteria
  );

  const rankedProjects = links
    .map((link) => {
      const project = normalizeProject(link.projects);
      const priority = buildRtpPriorityRationale(link.priority_scores ?? {}, priorityFramework.binding.criteria);
      const evidence = link.evidence_model_run_id
        ? summarizeRtpModelingEvidence(link.evidence_model_run_id, runTitleById.get(link.evidence_model_run_id) ?? null, kpiRows, {
            kpiReadFailed: evidenceKpiReadFailed,
          })
        : null;
      const awards = project ? awardsByProject.get(project.id) ?? [] : [];
      const disclosure = link.evidence_model_run_id ? evidenceDisclosures.disclosureFor(link.evidence_model_run_id) : null;
      return { id: link.id, project, portfolioRole: link.portfolio_role, priorityRationale: link.priority_rationale, priority, evidence, disclosure, awards };
    })
    .sort((a, b) => compareRtpPriorityAssessments(a.priority.summary, b.priority.summary));

  const horizon =
    typeof cycle.horizon_start_year === "number" && typeof cycle.horizon_end_year === "number"
      ? `${cycle.horizon_start_year}–${cycle.horizon_end_year}`
      : null;

  // An adopted or archived plan is no longer a draft anyone comments on.
  const settled = isSettledPlanStatus(cycle.status);
  const calendar = await loadWorkspaceCalendar(supabase, cycle.workspace_id);
  const reviewWindow = describePublicReviewWindow({
    status: cycle.status,
    openAt: cycle.public_review_open_at,
    closeAt: cycle.public_review_close_at,
    now: new Date(),
    calendar,
  });
  const reviewClosedLabel = settled && reviewWindow.state === "closed"
    ? formatRecordedMoment(cycle.public_review_close_at, calendar.timeZone)
    : null;

  return (
    <main className={PAGE_COLUMN}>
      <header className="border-b border-border pb-6">
        <p className="text-xs font-semibold text-muted-foreground">
          Regional Transportation Plan · Public view
        </p>
        <h1 className="min-w-0 break-words [overflow-wrap:anywhere] mt-2 text-[2rem] font-semibold leading-tight tracking-tight text-foreground sm:text-[2.35rem]">
          {cycle.title}
        </h1>
        <p className="mt-2 text-[0.95rem] text-muted-foreground">
          Project funding priorities
          {settled ? ` · Recorded stage: ${formatRtpCycleStatusLabel(cycle.status)}` : ""}
          {cycle.geography_label ? ` · ${cycle.geography_label}` : ""}
          {horizon ? ` · Horizon ${horizon}` : ""}
        </p>
        {reviewClosedLabel ? <p className="mt-2 text-muted-foreground">Public review closed {reviewClosedLabel}</p> : null}
        {cycle.summary ? <p className={`mt-4 ${PROSE} text-foreground/90`}>{cycle.summary}</p> : null}
      </header>

      {!settled ? (
        <section className="mt-6 rounded-lg border border-border bg-muted/30 p-4">
          <h2 className={`${NOTICE_HEADING} text-foreground`}>{reviewWindow.headline}</h2>
          <p className={`mt-2 ${PROSE} text-muted-foreground`}>{reviewWindow.detail}</p>
          {reviewWindow.state === "open" ? (
            <p className={`mt-2 ${PROSE}`}>
              <a href={`/plan/${shareToken}/document#public-review`} className="font-semibold text-foreground underline underline-offset-4">
                How to comment
              </a>
            </p>
          ) : null}
        </section>
      ) : null}

      {reviewWindow.conflict ? (
        <section className="mt-4 rounded-lg border border-amber-500/50 p-4">
          <h2 className={NOTICE_HEADING}>Conflicting public review information</h2>
          <p className={`mt-2 ${PROSE}`}>{reviewWindow.conflict}</p>
        </section>
      ) : null}

      {/*
        Disclosed to the reader, not just logged. The database's own message is
        deliberately NOT rendered here — `reads.messages()` is operator detail,
        and this page is public. What a resident needs is the fact that part of
        the page did not load, so an empty list below is not read as an answer.
      */}
      {reads.any ? (
        <section
          role="status"
          className="mt-6 rounded-lg border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/30"
        >
          <h2 className={`${NOTICE_HEADING} text-amber-900 dark:text-amber-200`}>
            Partial plan data unavailable
          </h2>
          <p className={`mt-2 ${PROSE} text-amber-900/90 dark:text-amber-200/90`}>{reads.describe()}</p>
          <p className={`mt-2 ${PROSE} text-amber-900/90 dark:text-amber-200/90`}>
            Please check back, or contact the agency that published this plan.
          </p>
        </section>
      ) : null}

      {/*
        This was a tinted box. It is the first thing the page says about the
        whole plan, so it now reads as the opening paragraph it always was —
        the policy basis stays with it, in the same breath as the claim it
        qualifies.
      */}
      {portfolio.projectCount > 0 ? (
        <section className="mt-10">
          <h2 className={SECTION_HEADING}>Portfolio assessment coverage</h2>
          <p className={`mt-3 ${PROSE} text-foreground/90`}>{portfolio.narrative}</p>
          <p className={`mt-3 ${PROSE} text-muted-foreground`}>
            {priorityFrameworkDisclosure.isUncited
              ? priorityFrameworkDisclosure.publicDetail
              : `${priorityFrameworkDisclosure.headline}. ${priorityFrameworkDisclosure.publicDetail}`}
          </p>
        </section>
      ) : null}

      {/*
        The same token opens the full plan document. Linked from here because
        a resident given the "what we're funding" link would otherwise have no
        route to the plan text itself, and the two pages answer different
        questions about the same plan.
      */}
      <p className={`mt-10 ${PROSE}`}>
        <a
          href={`/plan/${shareToken}/document`}
          className="font-semibold text-foreground underline underline-offset-4"
        >
          Read the full plan
        </a>
        <span className="text-muted-foreground">
          {": "}the plan&apos;s chapters, its financial element, and the full project lists.
        </span>
      </p>

      {/*
        Rendered only when its read succeeded: the page's amber banner already
        tells the reader part of the page is missing, and mounting the map
        over a failed read would draw an empty plan — the exact claim a failed
        read may not make. A collection with zero located projects still
        renders, because "no project has a location recorded yet" is a true
        statement the component makes honestly.
      */}
      {mapCollection ? (
        <section className="mt-8">
          <RtpCycleProjectMap audience="public" collection={mapCollection} />
        </section>
      ) : null}

      <section className="mt-14">
        <h2 className={SECTION_HEADING}>Projects and assessment coverage</h2>
        <p className={`mt-3 ${PROSE} text-muted-foreground`}>
          Complete assessments appear first, ranked by score. Partial and unrated assessments follow without a priority ranking.
        </p>
        {rankedProjects.length === 0 ? (
          linksFailed ? (
            // "No projects have been published" is a claim about the plan. A
            // failed read cannot make it — and on a public page that sentence
            // would tell a resident the agency has funded nothing.
            <p className={`mt-3 ${PROSE} text-muted-foreground`}>
              The project list could not be loaded, so it is not shown. This does not mean the plan
              has no projects.
            </p>
          ) : (
            <p className={`mt-3 ${PROSE} text-muted-foreground`}>No projects have been published for this plan yet.</p>
          )
        ) : (
          // ONE PROJECT PER ENTRY, NOT ONE CARD PER PROJECT. Each project was a
          // bordered card holding a bordered warning; a plan read as a stack of
          // forms. The rule between entries does the same separating work, and
          // the modeling caveats keep their own words — a run's engine, status
          // and claim tier still travel with every cited figure, and a warning
          // about a cited run is still marked as a warning.
          <ol className="mt-6 border-t border-border/70">
            {rankedProjects.map((entry) => (
              <li key={entry.id} className="border-b border-border/70 pb-6 pt-7">
                <h3 className={ITEM_HEADING}>{entry.project?.name ?? "Project"}</h3>
                <p className="mt-2 text-[0.95rem] text-muted-foreground">
                  {formatRtpPortfolioRoleLabel(entry.portfolioRole)}
                  {` · ${priorityAssessmentLabel(entry.priority.summary)}`}
                </p>
                <p className={`mt-3 ${PROSE} text-foreground/90`}>
                  {entry.priority.summary.scoredCriteria > 0
                    ? entry.priority.narrative
                    : entry.priorityRationale?.trim() || entry.project?.summary?.trim() || "Prioritization rationale to be published."}
                </p>
                {entry.evidence ? (
                  <div className="mt-3 text-[0.95rem] leading-[1.6] text-muted-foreground">
                    <p>
                      <span className="font-semibold text-foreground">Modeling evidence</span>
                      {entry.evidence.runTitle ? ` (${entry.evidence.runTitle})` : ""}: {formatRtpModelingEvidenceLine(entry.evidence)}
                    </p>
                    {entry.disclosure ? (
                      <p className="mt-1">
                        <span className="font-semibold text-foreground">Cited run</span>: {formatRtpEvidenceRunDisclosureLine(entry.disclosure)}
                      </p>
                    ) : null}
                    {entry.disclosure
                      ? rtpEvidenceRunWarnings(entry.disclosure).map((warning) => (
                          <p
                            key={warning}
                            className="mt-2 border-l-2 border-amber-400/70 pl-3 text-amber-800 dark:text-amber-200"
                          >
                            {warning}
                          </p>
                        ))
                      : null}
                  </div>
                ) : null}
                {entry.awards.length > 0 ? (
                  <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted-foreground">
                    <span className="font-semibold text-foreground">Committed funding</span>:{" "}
                    {groupByCurrency(entry.awards, (award) => award.currency)
                      .map(({ rows }) => {
                        const currency = rows[0].currency;
                        const limits = rows.reduce((sum, award) => sum + moneyCents(award.awarded_amount ?? 0), BigInt(0));
                        const releases = releasedByCurrency(rows);
                        const released = moneyCents(releases[0]?.amount ?? 0);
                        const committed = moneyFromCents(limits - released);
                        return formatMoney(committed, { precision: "auto", currency }) + (released > BigInt(0)
                          ? releasedAtCloseoutAside({ released: releases }) + ", " + awardLimitsBeforeReleaseText(committed, moneyFromCents(released), currency)
                          : "");
                      })
                      .join(" and ")} across{" "}
                    {entry.awards.length === 1 ? "1 award" : `${entry.awards.length} awards`} ·{" "}
                    {entry.awards.map((award) => award.title).join(" · ")}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <footer className="mt-14 border-t border-border pt-5 text-[0.95rem] leading-[1.6] text-muted-foreground">
        <p>
          This is a read-only public view published by the agency. Modeling figures are screening-grade and cited to a
          specific model run; committed funding reflects the awards the agency has entered. Priorities reflect local, county, state, and federal goals (VMT/GHG
          reduction, safety, equity, and multimodal access).
        </p>
      </footer>
    </main>
  );
}
