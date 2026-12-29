import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { GrantsQueueCallout } from "@/components/grants/grants-queue-callout";
import { loadWorkspaceOperationsSummaryForWorkspace } from "@/lib/operations/workspace-summary";
import { createWorkspaceOperationsSupabaseStub } from "./helpers/workspace-operations-stub";

vi.mock("server-only", () => ({}));

it.each([["America/Los_Angeles", "Next call", 1], ["Pacific/Honolulu", "River bridge", 2]] as const)(
  "starts the rendered Grants queue with the first open call in %s", async (timeZone, title, count) => {
    vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(new Date("2027-01-05T09:00:00Z"));
    try {
      const call = { opportunity_status: "open", decision_state: "pursue", has_source_backed_issuance: false };
      const client = createWorkspaceOperationsSupabaseStub({
        workspaces: [{ time_zone: timeZone, home_country_code: "US" }],
        funding_opportunities: [
          { ...call, id: "a", title: "River bridge", closes_at: "2027-01-04T23:59:59Z" },
          { ...call, id: "b", title: "Next call", closes_at: "2027-01-06T09:00:00Z" },
        ],
      });
      const summary = await loadWorkspaceOperationsSummaryForWorkspace(client, "workspace-1");
      const command = summary.fullCommandQueue.find(row => row.key === "funding-windows-closing")!;
      expect(renderToStaticMarkup(<GrantsQueueCallout kind="workspace" command={command} canAct />)).toContain(title);
      expect(summary.calendar?.timeZone).toBe(timeZone);
      expect(summary.counts.closingSoonFundingOpportunities).toBe(count);
    } finally {
      vi.useRealTimers();
    }
  }
);
