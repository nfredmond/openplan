import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ProgramCycleMetadataCard } from "@/app/(app)/programs/[programId]/_components/program-overview-cards";

/**
 * The program form asks for "Nominations due (America/Los_Angeles)". The page
 * that shows the saved date printed it on the server's clock with no zone, so
 * 5:00 PM on July 31 came back as "8/1/2027, 12:00:00 AM".
 */
const program = {
  funding_classification: null, sponsor_agency: null, owner_label: null, cadence_label: null,
  fiscal_year_start: null, fiscal_year_end: null,
  nomination_due_at: "2027-08-01T00:00:00.000Z",
  adoption_target_at: "2027-12-16T02:30:00.000Z",
  created_at: "2027-01-05T07:15:00.000Z",
  updated_at: null,
};

describe("a program's dates read on the workspace clock", () => {
  it("prints the day and time that were entered, with the zone named", () => {
    render(
      <ProgramCycleMetadataCard
        program={program}
        linkedProjectCount={0}
        calendar={{ timeZone: "America/Los_Angeles", source: "workspace_setting" }}
      />
    );
    expect(screen.getByText("July 31, 2027 at 17:00 (America/Los_Angeles)")).toBeInTheDocument();
    expect(screen.getByText("December 15, 2027 at 18:30 (America/Los_Angeles)")).toBeInTheDocument();
    expect(screen.getByText("Created January 4, 2027 at 23:15 (America/Los_Angeles)")).toBeInTheDocument();
    expect(screen.getByText("Updated date not recorded")).toBeInTheDocument();
  });

  it("names UTC for a workspace with no zone, and says a missing date is not set", () => {
    render(
      <ProgramCycleMetadataCard
        program={{ ...program, adoption_target_at: null }}
        linkedProjectCount={0}
        calendar={{ timeZone: "UTC", source: "utc_fallback" }}
      />
    );
    expect(screen.getByText("August 1, 2027 at 00:00 (UTC, no workspace time zone set)")).toBeInTheDocument();
    expect(screen.getByText("Adoption target").nextElementSibling).toHaveTextContent("Not set");
  });
});
