import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";
import { formatCurrency } from "@/lib/grants/award-currency";
import type { ProgramOption, ProjectOption } from "@/lib/grants/page-helpers";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

export type OpportunityCreatorMode = "sourcing" | "gap" | "default";

export type FundingGapProjectContext = {
  summary: {
    unfundedAfterLikelyAmount: number;
    likelyFundingAmount: number;
    fundingNeedAmount: number;
  };
};

export type FundingSourcingProjectContext = {
  fundingNeedAmount: number;
  localMatchNeedAmount: number;
};

export function GrantsOpportunityCreatorSection({
  fundingOpportunityCreatorProject,
  fundingOpportunityCreatorMode,
  focusedFundingGapProject,
  focusedFundingSourcingProject,
  activeFocusedProjectId,
  programOptions,
  projectOptions,
  calendar,
}: {
  calendar?: WorkspaceCalendar | null;
  fundingOpportunityCreatorProject: ProjectOption | null;
  fundingOpportunityCreatorMode: OpportunityCreatorMode;
  focusedFundingGapProject: FundingGapProjectContext | null;
  focusedFundingSourcingProject: FundingSourcingProjectContext | null;
  activeFocusedProjectId: string | null;
  programOptions: ProgramOption[];
  projectOptions: ProjectOption[];
}) {
  const isFocused =
    fundingOpportunityCreatorProject !== null &&
    activeFocusedProjectId === fundingOpportunityCreatorProject.id;

  const title =
    fundingOpportunityCreatorMode === "gap" && fundingOpportunityCreatorProject
      ? `Additional funding for ${fundingOpportunityCreatorProject.name}`
      : fundingOpportunityCreatorProject
        ? `Funding opportunity for ${fundingOpportunityCreatorProject.name}`
        : "New funding opportunity";

  const description =
    fundingOpportunityCreatorMode === "gap" && fundingOpportunityCreatorProject
      ? `Record additional grant opportunities for the remaining funding gap on ${fundingOpportunityCreatorProject.name}.`
      : fundingOpportunityCreatorProject
        ? `Record candidate grant opportunities for ${fundingOpportunityCreatorProject.name}.`
        : "Create a shared grant record tied to a project or program so pursue, monitor, skip, award, and reimbursement work all point back to the same shared record.";

  return (
    <div
      id="grants-opportunity-creator"
      className={
        isFocused
          ? "rounded-[1.7rem] ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]"
          : ""
      }
    >
      <FundingOpportunityCreator
        programs={programOptions}
        projects={projectOptions}
        defaultProjectId={fundingOpportunityCreatorProject?.id ?? null}
        calendar={calendar}
        title={title}
        description={description}
      />
      {isFocused && fundingOpportunityCreatorProject ? (
        <div className="mt-3 rounded-2xl border border-sky-400/35 bg-sky-400/10 px-4 py-3 text-sm text-sky-950 dark:text-sky-100">
          <p className="font-semibold">Selected workspace priority</p>
          <p className="mt-1">
            {fundingOpportunityCreatorMode === "gap" && focusedFundingGapProject
              ? `${fundingOpportunityCreatorProject.name} still carries an uncovered funding gap after current pursued dollars. Source another realistic grant here so the gap can shrink on the shared grant record.`
              : `${fundingOpportunityCreatorProject.name} still needs sourced opportunities. Start with the highest-fit grant record here so pursue, award, and reimbursement work can stay on the shared grant record.`}
          </p>
          {fundingOpportunityCreatorMode === "gap" && focusedFundingGapProject ? (
            <p className="mt-1 text-xs font-medium">
              Remaining gap {formatCurrency(focusedFundingGapProject.summary.unfundedAfterLikelyAmount)}
              {focusedFundingGapProject.summary.likelyFundingAmount > 0
                ? ` · Pursued ${formatCurrency(focusedFundingGapProject.summary.likelyFundingAmount)}`
                : ""}
              {focusedFundingGapProject.summary.fundingNeedAmount > 0
                ? ` · Need ${formatCurrency(focusedFundingGapProject.summary.fundingNeedAmount)}`
                : ""}
            </p>
          ) : focusedFundingSourcingProject ? (
            <p className="mt-1 text-xs font-medium">
              Funding need {formatCurrency(focusedFundingSourcingProject.fundingNeedAmount)}
              {focusedFundingSourcingProject.localMatchNeedAmount > 0
                ? ` · Local match ${formatCurrency(focusedFundingSourcingProject.localMatchNeedAmount)}`
                : ""}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
