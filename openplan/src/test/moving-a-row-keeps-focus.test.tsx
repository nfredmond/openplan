import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AllocationRuleBuilder } from "@/components/measures/allocation-rule-builder";
import { emptyReserveDraft, emptyRuleDraft } from "@/components/measures/allocation-rule-draft";
import { RtpReportSectionControls } from "@/components/reports/rtp-report-section-controls";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

/** Press a Move button in the row a text belongs to, from the keyboard's place on it. */
function press(row: HTMLElement, name: "Move up" | "Move down") {
  const button = within(row).getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
  // A browser drops focus when the button turns off. jsdom does not.
  if (document.activeElement instanceof HTMLButtonElement && document.activeElement.disabled) document.activeElement.blur();
}

describe("moving a row by keyboard keeps focus on that row", () => {
  it("in a board packet's section list", () => {
    const section = (id: string, title: string, sortOrder: number) => ({ id, sectionKey: id, title, enabled: true, sortOrder });
    render(<RtpReportSectionControls reportId="r1" cycleStatus="draft" sections={[section("a", "Funding", 0), section("b", "Projects", 1), section("c", "Maps", 2)]} />);
    const row = (title: string) => screen.getByText(title).closest<HTMLElement>(".module-row-card")!;

    press(row("Funding"), "Move down");
    expect(document.activeElement).toBe(within(row("Funding")).getByRole("button", { name: "Move down" }));
    // At the end of the list Move down is off, so the row's other button.
    press(row("Funding"), "Move down");
    expect(document.activeElement).toBe(within(row("Funding")).getByRole("button", { name: "Move up" }));
  });

  it("in a sales tax measure's reserves", () => {
    const reserves = ["Bridges", "Transit"].map((label) => ({ ...emptyReserveDraft(), label }));
    function Harness() {
      const [draft, setDraft] = useState({ ...emptyRuleDraft(), categories: [], reserves });
      return <AllocationRuleBuilder draft={draft} problems={[]} onChange={setDraft} />;
    }
    render(<Harness />);
    const row = (label: string) => screen.getByDisplayValue(label).closest<HTMLElement>("li, div.rounded-\\[0\\.5rem\\]")!;

    press(row("Bridges"), "Move down");
    expect(document.activeElement).toBe(within(row("Bridges")).getByRole("button", { name: "Move up" }));
  });
});
