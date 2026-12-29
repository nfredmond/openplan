import { navLabel } from "@/components/nav/nav-registry";
import type { ReactNode } from "react";
import { FigureRow } from "@/components/ui/figure-row";
import { PageHeader } from "@/components/ui/page-header";
import { formatUsdAmount } from "./_helpers";

type Props = {
  /** The page's primary action. The registry page passes the cycle creator. */
  actions: ReactNode;
  /** Off while the workspace has no plan: a row of zeroes tells nobody anything. */
  showFigures?: boolean;
  cycleCount: number;
  draftCount: number;
  publicReviewCount: number;
  adoptedCount: number;
  readyFoundationCount: number;
  linkedProjectCount: number;
  fundedProjectCount: number;
  likelyCoveredProjectCount: number;
  unfundedProjectCount: number;
  gapCountAtMost: boolean;
  paidReimbursementTotal: number;
  outstandingReimbursementTotal: number;
  uninvoicedAwardTotal: number;
};

export function RtpRegistryOverview({
  actions,
  showFigures = true,
  cycleCount,
  draftCount,
  publicReviewCount,
  adoptedCount,
  readyFoundationCount,
  linkedProjectCount,
  fundedProjectCount,
  likelyCoveredProjectCount,
  unfundedProjectCount,
  gapCountAtMost,
  paidReimbursementTotal,
  outstandingReimbursementTotal,
  uninvoicedAwardTotal,
}: Props) {
  return (
    <PageHeader
      title={navLabel("/rtp")}
      description="One record per plan, with its projects, chapters, public review and funding."
      actions={actions}
    >
      {showFigures ? (
        <FigureRow
          label="Regional plan figures"
          figures={[
            {
              label: "Plans",
              value: cycleCount,
              note: `${draftCount} draft, ${publicReviewCount} at the public review stage`,
            },
            {
              label: "Adopted",
              value: adoptedCount,
              note: `${readyFoundationCount} ready for projects`,
            },
            {
              label: "Linked projects",
              value: linkedProjectCount,
              note: `${fundedProjectCount} funded, ${likelyCoveredProjectCount} likely, ${gapCountAtMost ? "at most " : ""}${unfundedProjectCount} with a gap`,
            },
            {
              label: "Reimbursement outstanding",
              value: formatUsdAmount(outstandingReimbursementTotal),
              note: `${formatUsdAmount(paidReimbursementTotal)} paid, ${formatUsdAmount(uninvoicedAwardTotal)} not invoiced`,
            },
          ]}
        />
      ) : null}
    </PageHeader>
  );
}
