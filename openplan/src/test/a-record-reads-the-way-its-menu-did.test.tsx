vi.mock("server-only", () => ({}));
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import { buildProjectTimelineItems } from "@/app/(app)/projects/[projectId]/_components/_timeline";
import type { MilestoneRow, ProjectRow, SubmittalRow } from "@/app/(app)/projects/[projectId]/_components/_types";
import { ProjectRecordComposer } from "@/components/projects/project-record-composer";
import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { titleize } from "@/lib/ui/value-label";
import { buildDb, loadSeededMyWork } from "./helpers/fake-my-work-tables";

/**
 * A planner picks "PS&E" from a menu. The saved record used to come back as
 * "Ps E" on the delivery board and "ps_e" in the next-deadline line, because
 * each screen spelled the stored value itself.
 *
 * The expected words come from the menu as rendered, so an option added to the
 * list is checked on every screen without editing this file.
 */
type Choice = { value: string; label: string };

function menuChoices(openTestId: string, label: string): Choice[] {
  render(<ProjectRecordComposer projectId="p-1" workspaceId="w-1" calendar={null} />);
  fireEvent.click(screen.getByTestId(openTestId));
  const choices = within(screen.getByLabelText(label))
    .getAllByRole("option")
    .map((option) => ({ value: (option as HTMLOptionElement).value, label: option.textContent ?? "" }));
  cleanup();
  return choices;
}

const milestone = (phase: string) =>
  ({ id: "m-1", title: "Checkpoint", status: "scheduled", milestone_type: "schedule", phase_code: phase, target_date: "2026-09-15", actual_date: null, summary: null, notes: null, owner_label: null, assignee_user_id: null, created_at: "2026-08-01T00:00:00.000Z" }) as unknown as MilestoneRow;
const submittal = (type: string, status = "draft") =>
  ({ id: "s-1", title: "Sent item", status, submittal_type: type, due_date: "2026-09-20", submitted_at: null, review_cycle: 1, agency_label: null, notes: null, reference_number: null, assignee_user_id: null, created_at: "2026-08-01T00:00:00.000Z" }) as unknown as SubmittalRow;

function renderBoard(milestones: MilestoneRow[], submittals: SubmittalRow[]) {
  const summary = buildProjectControlsSummary(milestones, submittals, [], undefined, "2026-08-20T00:00:00.000Z");
  render(
    <ProjectDeliveryBoard
      projectInvoices={[]}
      project={{ id: "p-1", workspace_id: "w-1", name: "Corridor Study", status: "active", delivery_phase: "scoping" } as ProjectRow}
      projectControlsSummary={summary}
      invoiceSummary={summary.invoiceSummary}
      recommendedReport={null}
      firstBlockedMilestone={null}
      firstOverdueMilestone={null}
      firstOverdueSubmittal={null}
      firstOverdueInvoice={null}
      projectMilestonesPending={false}
      milestones={milestones}
      prioritizedMilestones={milestones}
      projectSubmittalsPending={false}
      submittals={submittals}
      prioritizedSubmittals={submittals}
      deliverables={[]}
      budgetSummaryByDeliverableId={new Map()}
      assigneeRoster={{ ok: true, members: [] }}
      canWrite={false}
    />
  );
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ members: [] }) })));
});
afterEach(() => vi.unstubAllGlobals());

describe("a saved record reads the way its menu did", () => {
  it("prints every phase in the menu's words on the board, the next deadline and My Work", async () => {
    const choices = menuChoices("project-record-open-milestone", "Project phase");
    expect(choices.map((choice) => choice.label)).toEqual(expect.arrayContaining(["PS&E", "ROW / Utilities", "Advertise / Award"]));

    for (const { value, label } of choices) {
      renderBoard([milestone(value)], []);
      expect(screen.getAllByText(label).length, value).toBeGreaterThan(0);
      expect(screen.getByText(`${label} · target`, { exact: false }), value).toBeTruthy();
      cleanup();

      const controls = buildProjectControlsSummary([milestone(value)], [], [], undefined, "2026-08-20T00:00:00.000Z");
      expect(controls.deadlineSummary.nextDeadline?.detail).toBe(`${label} phase`);

      const db = buildDb();
      db.project_milestones = [{ ...db.project_milestones[0], phase_code: value }];
      const { result } = await loadSeededMyWork({ db });
      expect(result.items.find((item) => item.id === "m-mine")?.detail).toContain(`${label} phase checkpoint`);
    }
  });

  it("prints every package type in the menu's words on the board, the timeline, the next deadline and My Work", async () => {
    const choices = menuChoices("project-record-open-submittal", "Package type");
    expect(choices.map((choice) => choice.label)).toEqual(expect.arrayContaining(["PS&E", "Invoice backup"]));

    for (const { value, label } of choices) {
      renderBoard([], [submittal(value)]);
      expect(screen.getAllByText(label).length, value).toBeGreaterThan(0);
      expect(screen.getByText(`${label} · due`, { exact: false }), value).toBeTruthy();
      cleanup();

      const [timeline] = buildProjectTimelineItems({
        milestones: [], submittals: [submittal(value)], projectInvoices: [], deliverables: [], risks: [], issues: [], decisions: [], meetings: [], recentRuns: [], citedModelRuns: [], citedCountyRuns: [], recentGateDecisions: [],
      } as unknown as Parameters<typeof buildProjectTimelineItems>[0]);
      expect(timeline.description).toBe(label);
      const [underAward] = buildProjectTimelineItems({
        milestones: [], submittals: [{ ...submittal(value), funding_award_id: "a-1", funding_awards: { title: "Trail award" } }], projectInvoices: [], deliverables: [], risks: [], issues: [], decisions: [], meetings: [], recentRuns: [], citedModelRuns: [], citedCountyRuns: [], recentGateDecisions: [],
      } as unknown as Parameters<typeof buildProjectTimelineItems>[0]);
      expect(underAward.description).toBe(`${label} · Award Trail award`);

      const controls = buildProjectControlsSummary([], [submittal(value)], [], undefined, "2026-08-20T00:00:00.000Z");
      const db = buildDb();
      db.project_submittals = [{ ...db.project_submittals[0], submittal_type: value }];
      const { result } = await loadSeededMyWork({ db });
      for (const detail of [controls.deadlineSummary.nextDeadline?.detail ?? "", result.items.find((item) => item.id === "s-mine")?.detail ?? ""]) {
        expect(detail.startsWith(label), detail).toBe(true);
        expect(detail).not.toMatch(/packet packet|package packet/i);
      }

      // Sent, the packet stays on the board's deadline list as with the reviewer.
      const sent = [submittal(value, "submitted")];
      const sentDetail = buildProjectControlsSummary([], sent, [], undefined, "2026-08-20T00:00:00.000Z").deadlineSummary.items[0]?.detail ?? "";
      expect(sentDetail).toBe(label);
      renderBoard([], sent);
      expect(screen.getAllByText(label).length, value).toBeGreaterThan(0);
      expect(screen.getAllByText("With reviewer").length, value).toBeGreaterThan(0);
      cleanup();
    }
  });

  it("keeps acronyms in capitals and leaves ordinary words alone", () => {
    expect(titleize("gtfs")).toBe("GTFS");
    expect(titleize("ceqa_vmt")).toBe("CEQA VMT");
    expect(titleize("comment_collection")).toBe("Comment Collection");
    expect(titleize("in-progress")).toBe("In Progress");
    // A stored word that is also an object property must not read as code.
    expect(titleize("constructor")).toBe("Constructor");
    expect(titleize(null)).toBe("Unknown");
  });
});
