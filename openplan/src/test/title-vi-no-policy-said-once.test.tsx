import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TitleViServiceEquityPanel } from "@/components/data-hub/title-vi-service-equity-panel";
import { titleViPolicyGaps } from "@/lib/title-vi/policy";

const WORKSPACE_ID = "ec000000-0000-4000-8000-000000000001";

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      // The policy route's own answer for a workspace with no policy, gaps included.
      path.includes("/policy?")
        ? Promise.resolve(json({ policy: null, gaps: titleViPolicyGaps(null), canEdit: true }))
        : new Promise<Response>(() => {})
    )
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("says once that no Title VI policy is recorded", async () => {
  render(<TitleViServiceEquityPanel workspaceId={WORKSPACE_ID} today="2026-12-24" feedVersionRevision="r1" />);

  await waitFor(() => expect(screen.getByText(/Record your adopted policy/)).toBeInTheDocument());
  expect(screen.getAllByText(/OpenPlan supplies no default thresholds/)).toHaveLength(1);
});
