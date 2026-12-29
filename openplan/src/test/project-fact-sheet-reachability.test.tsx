/** @vitest-environment jsdom */
import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/invoicing/contracts/project-contracts", () => ({ ProjectContracts: () => null }));
vi.mock("@/components/projects/project-identity-editor", () => ({ ProjectIdentityEditor: () => null }));
vi.mock("@/components/projects/project-stage-gate-board", () => ({ ProjectStageGateBoard: () => null }));
vi.mock("@/app/(app)/projects/[projectId]/_components/project-posture-header", () => ({
  ProjectPostureHeader: () => null, ProjectReportStatus: () => null, ProjectPlanLinks: () => null,
}));
vi.mock("@/app/(app)/projects/[projectId]/_components/project-jurisdiction-readiness", () => ({ ProjectJurisdictionReadiness: () => null }));
vi.mock("@/app/(app)/projects/[projectId]/_components/project-posture-unified", () => ({ ProjectPostureUnified: () => null }));
vi.mock("@/app/(app)/projects/[projectId]/_components/project-spine-board", () => ({ ProjectSpineBoard: () => null }));

import { ProjectOverviewTab } from "@/app/(app)/projects/[projectId]/_components/project-overview-tab";

describe("project fact sheet reachability", () => {
  it("offers the fact sheet as a PDF and as a web page from the project overview", () => {
    const projectId = "44444444-4444-4444-8444-444444444444";
    const props = {
      contractSection: null,
      postureHeader: { project: { id: projectId, workspace_id: "33333333-3333-4333-8333-333333333333" } },
      stageGateSummary: null,
      reviewUnavailableReason: null,
    } as unknown as ComponentProps<typeof ProjectOverviewTab>;

    render(<ProjectOverviewTab {...props} />);

    const pdf = screen.getByRole("link", { name: "Fact sheet (PDF)" });
    expect(pdf).toHaveAttribute("href", `/api/projects/${projectId}/fact-sheet`);
    expect(pdf).toHaveAttribute("download");
    const page = screen.getByRole("link", { name: "Fact sheet (web page)" });
    expect(page).toHaveAttribute("href", `/api/projects/${projectId}/fact-sheet?format=html`);
    expect(page).toHaveAttribute("target", "_blank");
  });
});
