import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectEvidenceAndActivity } from "@/app/(app)/projects/[projectId]/_components/project-evidence-activity";
import { ProjectPostureUnified } from "@/app/(app)/projects/[projectId]/_components/project-posture-unified";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// Client-side creators/editors are not what these tests are about; the panel
// under test is the empty-runs prompt and the link it hands the planner.
vi.mock("@/components/aerial/aerial-evidence-package-creator", () => ({
  AerialEvidencePackageCreator: () => <div data-testid="aerial-write-control" />,
}));
vi.mock("@/components/aerial/aerial-mission-creator", () => ({
  AerialMissionCreator: () => <div data-testid="aerial-write-control" />,
}));
vi.mock("@/components/aerial/aerial-mission-status-editor", () => ({
  AerialMissionStatusEditor: () => <div data-testid="aerial-write-control" />,
}));

afterEach(() => {
  cleanup();
});

function baseProps(projectId: string) {
  return {
    dataHubMigrationPending: false,
    linkedDatasets: [],
    recentRuns: [],
    aerialProjectPosture: {
      missionCount: 0,
      activeMissionCount: 0,
      completeMissionCount: 0,
      readyPackageCount: 0,
      verificationReadiness: "none" as const,
    },
    aerialProjectPostureDetail: null,
    aerialMissions: [],
    aerialPackages: [],
    projectId,
    projectPlaceLabel: null,
    timelineItems: [],
    canWrite: true,
  };
}

const ONE_MISSION = {
  aerialProjectPosture: {
    missionCount: 1,
    activeMissionCount: 1,
    completeMissionCount: 0,
    readyPackageCount: 0,
    verificationReadiness: "none" as const,
  },
  aerialMissions: [{
    id: "mission-1",
    title: "Bridge approach survey",
    status: "planned",
    mission_type: "corridor_survey",
    geography_label: null,
    collected_at: null,
    updated_at: "2026-12-01T00:00:00Z",
  }],
};

/**
 * The empty-runs prompt told a planner to open Corridor analysis and then
 * linked a bare "/explore" — from a page that KNOWS which project it is on.
 * /explore reads `?projectId=` and inherits the project's study area, so the
 * first run created from this prompt must start scoped to this project.
 */
describe("a project with one planned mission and no evidence packages", () => {
  const posture = { ...baseProps("proj-a").aerialProjectPosture, missionCount: 1 };

  it("does not say No missions above the mission count", () => {
    const { container } = render(
      <ProjectPostureUnified timeZone="UTC" rtpPosture={null} rtpPostureUpdatedAt={null}
        aerialPosture={posture} aerialPostureUpdatedAt="2026-12-29T01:18:00Z" />
    );
    expect(container.textContent).toContain("No packages yet");
    expect(container.textContent).toContain("1 mission · 0 active");
    expect(container.textContent).not.toContain("No missions");
  });

  it("does not call the verification readiness Unknown", () => {
    const { container } = render(
      <ProjectEvidenceAndActivity timeZone="UTC" {...baseProps("proj-a")} aerialProjectPosture={posture}
        aerialMissions={[{ id: "m1", title: "New visit", status: "planned", mission_type: "general",
          geography_label: null, collected_at: null, updated_at: "2026-12-29T01:18:00Z" }]} />
    );
    expect(container.textContent).toContain("Verification readinessNo packages yet");
    expect(container.textContent).not.toContain("Unknown");
  });
});

describe("ProjectEvidenceAndActivity", () => {
  it.each([
    { label: "no missions", extra: {}, controls: 1 },
    { label: "one mission", extra: ONE_MISSION, controls: 3 },
  ])("shows aerial records to a read-only member without the controls ($label)", ({ extra, controls }) => {
    const props = { ...baseProps("proj-a"), ...extra };
    const { unmount } = render(<ProjectEvidenceAndActivity timeZone="UTC" {...props} />);
    expect(screen.getAllByTestId("aerial-write-control")).toHaveLength(controls);
    unmount();

    render(<ProjectEvidenceAndActivity timeZone="UTC" {...props} canWrite={false} />);
    expect(screen.queryAllByTestId("aerial-write-control")).toHaveLength(0);
    if (controls === 3) {
      expect(screen.getByText("Bridge approach survey")).toBeInTheDocument();
      expect(screen.getByText("Planned")).toBeInTheDocument();
    } else {
      expect(screen.getByText("No aerial missions linked yet.")).toBeInTheDocument();
    }
  });

  it("sends the first-run prompt to Corridor analysis carrying this project", () => {
    render(<ProjectEvidenceAndActivity timeZone="UTC" {...baseProps("proj-a")} />);

    const link = screen.getByText("Corridor analysis").closest("a");
    expect(link?.getAttribute("href")).toBe("/explore?projectId=proj-a");
  });

  it("threads whichever project the page is on, rather than hardcoding one", () => {
    // Varied binding: one fixture cannot tell "threads the id" from
    // "hardcodes its value".
    render(<ProjectEvidenceAndActivity timeZone="UTC" {...baseProps("proj-b")} />);

    const link = screen.getByText("Corridor analysis").closest("a");
    expect(link?.getAttribute("href")).toBe("/explore?projectId=proj-b");
  });

  const run = (id: string) => ({ id, title: `Run ${id}`, created_at: "2026-11-16T10:00:00.000Z", summary_text: null });

  it("opens each listed run from its title", () => {
    render(<ProjectEvidenceAndActivity timeZone="UTC" {...baseProps("proj-a")} recentRuns={[run("run-a"), run("run-b")]} />);

    expect(screen.getByRole("link", { name: "Run run-a" })).toHaveAttribute("href", "/explore?runId=run-a#analysis-run-result");
    expect(screen.getByRole("link", { name: "Run run-b" })).toHaveAttribute("href", "/explore?runId=run-b#analysis-run-result");
  });
});
