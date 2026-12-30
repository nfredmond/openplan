import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";
import { FundingOpportunityDecisionControls } from "@/components/programs/funding-opportunity-decision-controls";
import { EngagementComposer } from "@/components/invoicing/engagement-composer";
import { ExtractionCandidateCard } from "@/components/rtp/extraction-candidate-card";
import { ProjectFundingProfileEditor } from "@/components/projects/project-funding-profile-editor";
import { MoneyField } from "@/components/programs/work-program/fields";
import { readTypedAmount, readTypedDecimal, readTypedNumber } from "@/lib/money/typed-amount";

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
  it("gives a saved amount back with its cents, and a whole amount without them", () => {
    render(<ProjectFundingProfileEditor projectId="p1" initialFundingNeedAmount={2500000} initialLocalMatchNeedAmount={50000.5} />);
    expect(screen.getByLabelText("Funding need")).toHaveValue("2500000");
    expect(screen.getByLabelText("Local match need")).toHaveValue("50000.50");
  });

  it("keeps an invalid proposal amount on screen and reports only complete edits", () => {
    const update = vi.fn();
    render(<MoneyField label="Prior balance" value={50} onChange={update} />);
    const field = screen.getByLabelText("Prior balance");
    fireEvent.change(field, { target: { value: "$50,00" } });
    // Said once the box is left, because $50,000 passes through $50,00 on the way.
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(field);
    expect(screen.getByRole("alert")).toHaveTextContent("Give the amount in dollars and cents");
    expect(update).not.toHaveBeenCalled();
    expect(field).toHaveValue("$50,00");
    expect(field).toBeInvalid();
    fireEvent.change(field, { target: { value: "$50,000" } });
    expect(update).toHaveBeenCalledWith(50000);
  });

  it("reads blank as not set and a plain figure as itself", () => {
    expect(readTypedAmount("  ", "amount")).toEqual({ ok: true, value: null });
    expect(readTypedAmount("250000", "amount")).toEqual({ ok: true, value: 250000 });
    expect(readTypedAmount(" 250000.50 ", "amount")).toEqual({ ok: true, value: 250000.5 });
    expect(readTypedAmount("0", "amount")).toEqual({ ok: true, value: 0 });
    expect(readTypedAmount(" $ 1,250.75 ", "amount")).toEqual({ ok: true, value: 1250.75 });
    expect(readTypedAmount("9007199254740993.01", "amount").ok).toBe(false);
    expect(readTypedAmount(".75", "amount")).toEqual({ ok: true, value: 0.75 });
    // An exact decimal route refuses a leading zero, so it never reaches one.
    expect(readTypedDecimal("007.50", "amount")).toEqual({ ok: true, value: "7.50" });
    expect(readTypedDecimal("0.50", "amount")).toEqual({ ok: true, value: "0.50" });
  });

  it("refuses every other entry with its own reason, and never reads one as blank", () => {
    expect(readTypedAmount("-5000", "amount")).toEqual({ ok: false, message: "The amount cannot be less than zero." });
    for (const wrong of ["25,00", "$", "$$250000", "1,000,00", "1 000", "1.000,00", "1.", "1e6", "250000 USD", "about 5", "1.2.3", "-", "25-0000", "Infinity"]) {
      expect(readTypedAmount(wrong, "amount"), wrong).toEqual({
        ok: false,
        message: "Give the amount in dollars and cents, such as $1,250.50.",
      });
    }
    expect(readTypedAmount("12.345", "amount")).toEqual({
      ok: false,
      message: "Give the amount to the cent, with no more than two decimal places.",
    });
  });
});

describe("a count, share or measure as typed", () => {
  it("shares the grouping rule, allows a minus sign and takes no dollar sign", () => {
    expect(readTypedNumber("1,250.5")).toBe(1250.5);
    expect(readTypedNumber("-3.2")).toBe(-3.2);
    for (const wrong of ["", "1,00", "1.000,50", "$5", "1e6", "0x64", "+5"]) expect(readTypedNumber(wrong), wrong).toBeNull();
  });
});

describe("a contract ceiling", () => {
  const engagement = {
    id: "eng-1", clientId: "client-1", projectId: "project-1", title: "On-call", referenceCode: "TO-3", engagementKind: "on_call",
    billingBasis: "lump_sum", notToExceedAmount: 250000, startDate: "2026-01-01", endDate: "2026-12-31", status: "active", notes: "Signed",
  };
  function mount(record: typeof engagement | null) {
    render(<EngagementComposer workspaceId="ws-1" canWrite clients={[{ id: "client-1", name: "City" }]} projects={[{ id: "project-1", name: "Main St" }]} defaultClientId="client-1" engagement={record} />);
    fireEvent.click(screen.getByRole("button", { name: record ? "Edit contract" : "Add contract" }));
    return screen.getByLabelText("Not-to-exceed") as HTMLInputElement;
  }

  it("is cleared when the planner empties the box, and leaves the rest as saved", async () => {
    const box = mount(engagement);
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.submit(box.form!);
    await waitFor(() => expect(transport).toHaveBeenCalledOnce());
    expect(sent()).toEqual({ workspaceId: "ws-1", notToExceedAmount: null });
  });

  it("is left out of a new engagement when blank", async () => {
    const box = mount(null);
    fireEvent.change(screen.getByLabelText("Contract title"), { target: { value: "Task order 1" } });
    fireEvent.submit(box.form!);
    await waitFor(() => expect(transport).toHaveBeenCalledOnce());
    expect(sent()).not.toHaveProperty("notToExceedAmount");
  });
});

describe("a figure read from an adopted plan", () => {
  function save(targetKind: string, proposedJson: Record<string, unknown>, typed: Record<string, string>) {
    render(
      <ExtractionCandidateCard
        rtpCycleId="cycle-1" bands={[{ id: "band-1", label: "Near term", startYear: 2026, endYear: 2035 }]} projects={[{ id: "project-1", name: "Main Street" }]} documentHref={null} canWrite blastRadius={null}
        candidate={{ id: "c-1", targetKind, proposedJson, page: 4, quote: "Quote", status: "proposed", reconciliation: { verdict: "new", matches: [], identityNote: "" } as never }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /change/i }));
    for (const [label, value] of Object.entries(typed)) fireEvent.change(screen.getByLabelText(new RegExp("^" + label)), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
  }

  it("names the dollar box plainly when it refuses it", () => {
    save("financial_line", { entryKind: "revenue", sourceName: "Measure R", amount: 100, horizonBandId: "band-1" }, { Amount: "1,00" });
    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByText("Give the amount in dollars and cents, such as $1,250.50.")).toBeInTheDocument();
  });

  it("labels the boxes with the same words as the proposal above them", () => {
    save("programmed_project", { projectName: "Main Street", projectId: "project-1", estimatedCost: 100 }, { "Project cost": "1,00" });
    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByText("Give the project cost in dollars and cents, such as $1,250.50.")).toBeInTheDocument();
  });

  it("refuses unclear grouping in a measure too", () => {
    save("performance_measure", { label: "Trips", baselineValue: 100 }, { "Baseline(?! year)": "1,00" });
    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByText("Baseline must be a number.")).toBeInTheDocument();
  });
});

describe("the likely award amount on a funding decision", () => {
  it("shows both cents when the amount ends in a dime", () => {
    render(<FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState="pursue" initialExpectedAwardAmount={1200000.5} />);
    expect(screen.getByLabelText("Likely award amount")).toHaveValue("1200000.50");
  });
  function mount() {
    render(
      <FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState="pursue" initialExpectedAwardAmount={250000} />
    );
    return screen.getByLabelText("Likely award amount") as HTMLInputElement;
  }
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save decision" }));

  it.each([
    ["-5000", "The likely award amount cannot be less than zero."],
    ["250,00", "Give the likely award amount in dollars and cents, such as $1,250.50."],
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

  it("saves a corrected amount, and leaves it alone when only notes change", async () => {
    const box = mount();
    fireEvent.change(box, { target: { value: "-5000" } });
    save();
    fireEvent.change(box, { target: { value: "300,000" } });
    expect(box).not.toHaveAttribute("aria-invalid");
    save();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Funding decision saved."));
    expect(sent(0).expectedAwardAmount).toBe(300000);

    fireEvent.change(screen.getByLabelText("Fit notes"), { target: { value: "Matches the corridor plan." } });
    save();
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual({ fitNotes: "Matches the corridor plan." });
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

  it("says the funding need leaves out local match", () => {
    mount();
    expect(screen.getByLabelText("Funding need")).toHaveAccessibleDescription("What awards must cover. Leave out local match.");
  });

  it("refuses misplaced commas instead of erasing the saved need", () => {
    mount();
    const need = screen.getByLabelText("Funding need");
    fireEvent.change(need, { target: { value: "2,60,000" } });
    save();

    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Give the funding need in dollars and cents, such as $1,250.50."
    );
    expect(need).toHaveValue("2,60,000");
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
    fireEvent.change(need, { target: { value: "$$2600000" } });
    fireEvent.change(screen.getByLabelText("Local match need"), { target: { value: "-1" } });
    save();
    expect(transport).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Give the funding need in dollars and cents, such as $1,250.50. The local match need cannot be less than zero."
    );
    expect(need).toHaveFocus();
  });

  it("saves a plain figure and still clears a box the planner emptied", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Funding need"), { target: { value: "$2,600,000" } });
    fireEvent.change(screen.getByLabelText("Local match need"), { target: { value: "" } });
    save();
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    expect(sent(0)).toMatchObject({ fundingNeedAmount: 2600000, localMatchNeedAmount: null });
  });
});

describe("the expected award on a new opportunity", () => {
  function fillAndSubmit(amount: string) {
    render(<FundingOpportunityCreator programs={[]} projects={[]} calendar={null} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));
    fireEvent.change(screen.getByLabelText("Opportunity name"), { target: { value: "2027 ATP cycle call" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.change(screen.getByPlaceholderText("250000"), { target: { value: amount } });
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));
  }

  it("refuses a partial group and keeps the entry", () => {
    fillAndSubmit("1,000,00");
    expect(screen.getByPlaceholderText("250000")).toHaveValue("1,000,00");
    expect(transport).not.toHaveBeenCalled();
    expect(
      screen.getAllByText("Give the expected award in dollars and cents, such as $1,250.50.").length
    ).toBeGreaterThan(0);
  });

  it.each(["1000000", "1,000,000", "$1,000,000.00"])("sends %s as a million", async (typed) => {
    fillAndSubmit(typed);
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    expect(sent(0).expectedAwardAmount).toBe(1000000);
  });
});
