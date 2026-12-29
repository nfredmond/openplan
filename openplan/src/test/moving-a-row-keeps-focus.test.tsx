import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AllocationRuleBuilder } from "@/components/measures/allocation-rule-builder";
import { emptyReserveDraft, emptyRuleDraft, type MeasureRuleDraft } from "@/components/measures/allocation-rule-draft";
import { ReportNarrativeDraftPanel } from "@/components/reports/report-narrative-draft-panel";
import { RtpReportSectionControls } from "@/components/reports/rtp-report-section-controls";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

/** Press a Move button in the row a text belongs to, from the keyboard's place on it. */
function press(row: HTMLElement, name: "Move up" | "Move down") {
  const button = within(row).getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
}

it("labels project report drafts by section title alone", () => {
  render(<ReportNarrativeDraftPanel reportId="r" sections={[{ sectionKey: "status_snapshot", title: "Project status" }]} initialDrafts={{}} />);
  expect(screen.getByText("Project status")).toBeInTheDocument();
  expect(screen.queryByText(/status_snapshot|section key/i)).toBeNull();
});

describe("moving a row by keyboard keeps focus on that row", () => {
  it("in a board packet's section list", () => {
    const section = (id: string, title: string, sortOrder: number) => ({ id, sectionKey: id, title, enabled: true, sortOrder });
    render(<RtpReportSectionControls reportId="r1" cycleStatus="draft" sections={[section("a", "Funding", 0), section("b", "Projects", 1), section("c", "Maps", 2)]} />);
    const row = (title: string) => screen.getByText(title).closest<HTMLElement>(".module-row-card")!;

    expect(within(row("Funding")).getByRole("checkbox", { name: "Funding" })).toBeChecked();
    expect(within(row("Funding")).queryByText(/^a$|sort 0/i)).toBeNull();
    press(row("Funding"), "Move down");
    expect(document.activeElement).toBe(within(row("Funding")).getByRole("button", { name: "Move down" }));
    // At the end of the list Move down is off, so the row's other button.
    press(row("Funding"), "Move down");
    expect(document.activeElement).toBe(within(row("Funding")).getByRole("button", { name: "Move up" }));
  });

  it("asks for a section when a board packet has none turned on, and does not save that", () => {
    render(<RtpReportSectionControls reportId="r1" cycleStatus="draft" sections={["cycle_overview", "chapter_digest"].map((key, sortOrder) => (
      { id: key, sectionKey: key, title: key, enabled: sortOrder === 0, sortOrder }))} />);
    const save = screen.getByRole("button", { name: "Save section layout" });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "cycle_overview" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Turn on at least one section to make this packet.");
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "chapter_digest" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save).toBeEnabled();
  });

  it("in a sales tax measure's reserves", () => {
    const reserves = ["Bridges", "Transit"].map((label) => ({ ...emptyReserveDraft(), label }));
    function Harness() {
      const [draft, setDraft] = useState<MeasureRuleDraft>({ ...emptyRuleDraft(), categories: [], reserves });
      return <AllocationRuleBuilder draft={draft} problems={[]} onChange={setDraft} />;
    }
    render(<Harness />);
    const row = (label: string) => screen.getByDisplayValue(label).closest<HTMLElement>("[role=group]")!;

    press(row("Bridges"), "Move down");
    expect(document.activeElement).toBe(within(row("Bridges")).getByRole("button", { name: "Move up" }));
  });
});
