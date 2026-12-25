import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";
import { FundingOpportunityDecisionControls } from "@/components/programs/funding-opportunity-decision-controls";
import { ProjectFundingProfileEditor } from "@/components/projects/project-funding-profile-editor";
import { readTypedAmount } from "@/lib/money/typed-amount";

/**
 * With $250,000 saved as the likely award, a planner typed -5000 and saved.
 * The page said "Funding decision saved." and the amount was gone: the form
 * read a wrong entry as blank and sent null, which the route takes as "clear
 * it". The project's funding need had the same fault by another road
 * ("2,500,000" is not a number to JSON, which sends null), and the opportunity
 * form saved "1,000,000" as 1.
 */

const transport = vi.fn();
const sent = (call = 0) => JSON.parse(String((transport.mock.calls[call] as [string, RequestInit])[1].body));

beforeEach(() => {
  transport.mockResolvedValue({ ok: true, status: 200, json: async () => ({ opportunity: { opportunity_status: "open" } }) });
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  transport.mockReset();
  vi.unstubAllGlobals();
});

describe("a money box as typed", () => {
  it("reads blank as not set and a plain figure as itself", () => {
    expect(readTypedAmount("  ", "amount")).toEqual({ ok: true, value: null });
    expect(readTypedAmount("250000", "amount")).toEqual({ ok: true, value: 250000 });
    expect(readTypedAmount(" 250000.50 ", "amount")).toEqual({ ok: true, value: 250000.5 });
    expect(readTypedAmount("0", "amount")).toEqual({ ok: true, value: 0 });
    expect(readTypedAmount(".75", "amount")).toEqual({ ok: true, value: 0.75 });
  });

  it("refuses every other entry with its own reason, and never reads one as blank", () => {
    expect(readTypedAmount("-5000", "amount")).toEqual({ ok: false, message: "The amount cannot be less than zero." });
    for (const wrong of ["250,000", "$250000", "1e6", "250000 USD", "about 5", "1.2.3", "-", "25-0000", "Infinity"]) {
      expect(readTypedAmount(wrong, "amount"), wrong).toEqual({
        ok: false,
        message: "Give the amount as a plain number, with no commas or currency sign.",
      });
    }
    expect(readTypedAmount("12.345", "amount")).toEqual({
      ok: false,
      message: "Give the amount to the cent, with no more than two decimal places.",
    });
  });
});

describe("the likely award amount on a funding decision", () => {
  function mount() {
    render(
      <FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState="pursue" initialExpectedAwardAmount={250000} />
    );
    return screen.getByLabelText("Likely award amount") as HTMLInputElement;
  }
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save decision" }));

  it.each([
    ["-5000", "The likely award amount cannot be less than zero."],
    ["250,000", "Give the likely award amount as a plain number, with no commas or currency sign."],
  ])("refuses %s, sends nothing and keeps what was typed", (typed, reason) => {
    const box = mount();
    fireEvent.change(box, { target: { value: typed } });
    save();

    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(reason);
    expect(screen.queryByRole("status")).toBeNull();
    expect(box).toHaveValue(typed);
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveFocus();
  });

  it("keeps the raw entry, which a number box would hand over as blank", () => {
    expect(mount()).not.toHaveAttribute("type", "number");
  });

  it("saves a corrected amount, and sends the saved one untouched when only notes change", async () => {
    const box = mount();
    fireEvent.change(box, { target: { value: "-5000" } });
    save();
    fireEvent.change(box, { target: { value: "300000" } });
    expect(box).not.toHaveAttribute("aria-invalid");
    save();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Funding decision saved."));
    expect(sent(0).expectedAwardAmount).toBe(300000);

    fireEvent.change(screen.getByLabelText("Fit notes"), { target: { value: "Matches the corridor plan." } });
    save();
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
    expect(sent(1)).toMatchObject({ expectedAwardAmount: 300000, fitNotes: "Matches the corridor plan." });
  });

  it("still clears the amount when the planner empties the box", async () => {
    const box = mount();
    fireEvent.change(box, { target: { value: "" } });
    save();
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    expect(sent(0).expectedAwardAmount).toBeNull();
  });
});

describe("a project's funding need", () => {
  function mount() {
    render(
      <ProjectFundingProfileEditor
        projectId="11111111-1111-4111-8111-111111111111"
        initialFundingNeedAmount={2500000}
        initialLocalMatchNeedAmount={500000}
      />
    );
  }
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save funding profile" }));

  it("refuses an amount with commas instead of erasing the saved need", () => {
    mount();
    const need = screen.getByLabelText("Funding need");
    fireEvent.change(need, { target: { value: "2,600,000" } });
    save();

    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Give the funding need as a plain number, with no commas or currency sign."
    );
    expect(need).toHaveValue("2,600,000");
    expect(need).toHaveAttribute("aria-invalid", "true");
    expect(need).toHaveFocus();
    expect(screen.getByLabelText("Local match need")).not.toHaveAttribute("aria-invalid");
  });

  it("refuses a negative local match on its own", () => {
    mount();
    const match = screen.getByLabelText("Local match need");
    fireEvent.change(match, { target: { value: "-1" } });
    save();
    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("The local match need cannot be less than zero.");
    expect(match).toHaveFocus();
  });

  it("gives both reasons when both amounts are wrong, and focuses the first", () => {
    mount();
    const need = screen.getByLabelText("Funding need");
    fireEvent.change(need, { target: { value: "$2600000" } });
    fireEvent.change(screen.getByLabelText("Local match need"), { target: { value: "-1" } });
    save();
    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Give the funding need as a plain number, with no commas or currency sign. The local match need cannot be less than zero."
    );
    expect(need).toHaveFocus();
  });

  it("saves a plain figure and still clears a box the planner emptied", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Funding need"), { target: { value: "2600000" } });
    fireEvent.change(screen.getByLabelText("Local match need"), { target: { value: "" } });
    save();
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    expect(sent(0)).toMatchObject({ fundingNeedAmount: 2600000, localMatchNeedAmount: null });
  });
});

describe("the expected award on a new opportunity", () => {
  function fillAndSubmit(amount: string) {
    render(<FundingOpportunityCreator programs={[]} projects={[]} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));
    fireEvent.change(screen.getByLabelText("Opportunity name"), { target: { value: "2027 ATP cycle call" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.change(screen.getByPlaceholderText("250000"), { target: { value: amount } });
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));
  }

  it("refuses 1,000,000 instead of saving it as 1", () => {
    fillAndSubmit("1,000,000");
    expect(transport).not.toHaveBeenCalled();
    expect(
      screen.getAllByText("Give the expected award as a plain number, with no commas or currency sign.").length
    ).toBeGreaterThan(0);
  });

  it("sends a plain figure as typed", async () => {
    fillAndSubmit("1000000");
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    expect(sent(0).expectedAwardAmount).toBe(1000000);
  });
});
