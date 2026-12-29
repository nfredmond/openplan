import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";
import { GAP_LEAVES_OUT, fundingGapText, type FundingAmountsLeftOut } from "@/lib/projects/funding";
import { formatCurrency } from "@/lib/grants/award-currency";
import type { ProgramOption, ProjectOption } from "@/lib/grants/page-helpers";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

export type OpportunityCreatorMode = "sourcing" | "gap" | "default";

export type FundingGapProjectContext = {
  summary: FundingAmountsLeftOut & {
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
  calendar: WorkspaceCalendar | null;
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
      ? "Add another opportunity to close the remaining gap."
      : fundingOpportunityCreatorProject
        ? "Add an opportunity this project could pursue."
        : "Add a grant or proposal, and link it to a project or program.";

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
          <p className="font-semibold">Selected</p>
          {fundingOpportunityCreatorMode === "gap" && focusedFundingGapProject ? (
            <p className="mt-1 text-xs font-medium">
              Remaining gap {fundingGapText(formatCurrency(focusedFundingGapProject.summary.unfundedAfterLikelyAmount), focusedFundingGapProject.summary)}, {GAP_LEAVES_OUT}
              {focusedFundingGapProject.summary.likelyFundingAmount > 0
                ? ` · Pursued ${focusedFundingGapProject.summary.pursuedWithoutAmountCount ? "at least " : ""}${formatCurrency(focusedFundingGapProject.summary.likelyFundingAmount)}`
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
