import type { ReactNode } from "react";
import { formatMoney } from "@/lib/money/format";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ProjectFundingAwardCreator } from "@/components/projects/project-funding-award-creator";
import { StatusBadge } from "@/components/ui/status-badge";
import { projectLinkAnchorId } from "@/lib/grants/opportunity-project-link";
import { formatFundingOpportunityDecisionLabel } from "@/lib/programs/catalog";
import type { FundingOpportunityRow } from "@/lib/grants/page-helpers";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

type AwardedOpportunity = FundingOpportunityRow & {
  program: { id: string; title: string; funding_classification: string | null } | null;
  project: { id: string; name: string } | null;
};

export function GrantsAwardConversionSection({
  awardedOpportunitiesMissingRecords,
  awardConversionOpportunity,
  activeFocusedOpportunityId,
  awardCommandCallout,
  canRecordClosure = false,
  canLinkProject,
  workspaceCalendar,
  calendar,
}: {
  calendar?: WorkspaceCalendar | null;
  awardedOpportunitiesMissingRecords: AwardedOpportunity[];
  awardConversionOpportunity: AwardedOpportunity | null;
  activeFocusedOpportunityId: string | null;
  awardCommandCallout: ReactNode | null;
  /** Owner or admin (awards.close): may record an award as already closed. */
  canRecordClosure?: boolean;
  /**
   * May write grants (programs.write). Only then is there an award form, which
   * the save would refuse, and a project link on the opportunity's card.
   */
  canLinkProject: boolean;
  /** Null when the workspace calendar could not be read. Times then say UTC. */
  workspaceCalendar: WorkspaceCalendar | null;
}) {
  return (
    <article id="grants-award-conversion-lane" className="module-section-surface">
      {awardCommandCallout}
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Awarded opportunities without award records</h2>
          <p className="module-section-description">
            Marked awarded, or with an award notice on file. Check the latest notice before recording an award.
          </p>
        </div>
        <StatusBadge tone={awardedOpportunitiesMissingRecords.length > 0 ? "warning" : "success"}>
          {awardedOpportunitiesMissingRecords.length > 0 ? `${awardedOpportunitiesMissingRecords.length} missing` : "Award records current"}
        </StatusBadge>
      </div>

      {awardConversionOpportunity && !canLinkProject ? (
        // Links from the dashboard and the assistant still land here.
        <p id="grants-award-conversion-composer" className="mt-5 scroll-mt-24 text-sm text-muted-foreground">
          Your current access does not allow recording awards.
        </p>
      ) : awardConversionOpportunity ? (
        <div
          id="grants-award-conversion-composer"
          className={`mt-5 scroll-mt-24 rounded-3xl ${
            activeFocusedOpportunityId === awardConversionOpportunity.id
              ? "ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]"
              : ""
          }`}
        >
          <ProjectFundingAwardCreator
            projectId={awardConversionOpportunity.project?.id ?? ""}
            opportunityOptions={[{ id: awardConversionOpportunity.id, title: awardConversionOpportunity.title }]}
            defaultOpportunityId={awardConversionOpportunity.id}
            defaultProgramId={awardConversionOpportunity.program?.id ?? null}
            defaultTitle={`${awardConversionOpportunity.title} award`}
            canRecordClosure={canRecordClosure}
            calendar={calendar}
            titleLabel="Record the award"
            description={awardConversionOpportunity.title}
          />
        </div>
      ) : null}

      <div className="mt-5 grid gap-3">
        {awardedOpportunitiesMissingRecords.length > 0 ? (
          awardedOpportunitiesMissingRecords.map((opportunity) => {
            const projectHref = opportunity.project ? `/projects/${opportunity.project.id}#project-funding-opportunities` : null;
            const programHref = opportunity.program ? `/programs/${opportunity.program.id}#program-funding-opportunities` : null;

            return (
              <div
                key={`award-gap-${opportunity.id}`}
                id={`award-opportunity-${opportunity.id}`}
                className={`module-subpanel scroll-mt-24 ${
                  activeFocusedOpportunityId === opportunity.id
                    ? "ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]"
                    : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap gap-2">
                      <StatusBadge tone="warning">Award record missing</StatusBadge>
                      {activeFocusedOpportunityId === opportunity.id ? <StatusBadge tone="info">Selected</StatusBadge> : null}
                      {opportunity.project ? <StatusBadge tone="info">{opportunity.project.name}</StatusBadge> : null}
                      {opportunity.program ? <StatusBadge tone="info">{opportunity.program.title}</StatusBadge> : null}
                    </div>
                    <h3 className="mt-3 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{opportunity.title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {opportunity.summary || "No award record is linked to this opportunity."}
                    </p>
                  </div>
                  <div className="text-right text-sm">
                    <p className="font-semibold text-foreground">{formatMoney(opportunity.expected_award_amount, { precision: "whole", absent: "Not set" })}</p>
                    <p className="text-muted-foreground">Likely award</p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2 text-sm text-muted-foreground">
                  <span className="module-inline-item">Updated {formatWorkspaceRecordTime(opportunity.updated_at, workspaceCalendar)}</span>
                  <span className="module-inline-item">Decision {formatFundingOpportunityDecisionLabel(opportunity.decision_state)}</span>
                  <span className="module-inline-item">Agency {opportunity.agency_name ?? "Not set"}</span>
                </div>

                <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
                  {projectHref ? (
                    <Link href={projectHref} className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]">
                      Open project awards
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  ) : null}
                  {programHref ? (
                    <Link href={programHref} className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]">
                      Open program funding
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  ) : null}
                  {!projectHref && canLinkProject ? (
                    <Link
                      href={`/grants?tab=opportunities&focusOpportunityId=${opportunity.id}#${projectLinkAnchorId(opportunity.id)}`}
                      className="underline"
                    >
                      Link a project to record this award
                    </Link>
                  ) : null}
                </div>
              </div>
            );
          })
        ) : (
          <div className="module-subpanel text-sm text-muted-foreground">
            Every awarded opportunity has its award saved.
          </div>
        )}
      </div>
    </article>
  );
}
