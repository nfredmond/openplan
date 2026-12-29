"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { FundingOpportunityApplicationBodyProps } from "@/components/grants/funding-opportunity-application-body";
import { Button } from "@/components/ui/button";
import { loadOnUse } from "@/components/ui/load-on-use";

const ApplicationBody = loadOnUse<FundingOpportunityApplicationBodyProps>("The workspace", () =>
  import("@/components/grants/funding-opportunity-application-body").then(
    (module) => module.FundingOpportunityApplicationBody
  )
);

/**
 * The application workspace on an opportunity card: its heading and the button
 * that opens it. Every card on the Grants page carries one and it starts closed,
 * so the workspace itself is fetched when the first one is opened.
 */
export function FundingOpportunityApplicationWorkspace({
  pursuitKind = "grant",
  ...props
}: FundingOpportunityApplicationBodyProps) {
  const [isOpen, setIsOpen] = useState(false);
  // Mounted on first open and kept, so closing it keeps what was loaded and typed.
  const [wasOpened, setWasOpened] = useState(false);

  return (
    <div className="module-note mt-4 text-sm" data-testid="application-workspace">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="font-semibold text-foreground">{pursuitKind === "proposal" ? "Proposal workspace" : "Grant application workspace"}</h4>
          <p className="mt-1 text-muted-foreground">
            {pursuitKind === "proposal"
              ? "Assemble this RFP/RFQ response section by section: the proposal template seeds the structure, sections draft against workspace evidence (team qualifications only from uploaded documents), and the checklist tracks what the submission must carry. Every section is operator-reviewed before it is final."
              : "Assemble this opportunity's application section by section: seed the structure from a catalog template or build it custom, draft narrative sections against workspace evidence, and track the attachment checklist. Every section is operator-reviewed before it is final."}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setIsOpen(!isOpen);
            setWasOpened(true);
          }}
        >
          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          {isOpen
            ? pursuitKind === "proposal"
              ? "Close proposal workspace"
              : "Close application workspace"
            : pursuitKind === "proposal"
              ? "Open proposal workspace"
              : "Open application workspace"}
        </Button>
      </div>

      {wasOpened ? (
        <div className="mt-4" hidden={!isOpen}>
          <ApplicationBody pursuitKind={pursuitKind} {...props} />
        </div>
      ) : null}
    </div>
  );
}
