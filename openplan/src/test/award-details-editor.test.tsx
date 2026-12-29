import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

import { AwardDetailsEditor, type EditableAward } from "@/components/projects/award-details-editor";

const PACIFIC = { timeZone: "America/Los_Angeles", source: "workspace_setting" as const };
/** The money terms as the form opened on them. Any change to one of them sends them all. */
const TERMS = { awardedAmount: "100000.00", matchAmount: 10000, matchPosture: "partial", spendingStatus: "active", currencyCode: null };
const fetchMock = vi.fn();

function award(overrides: Partial<EditableAward> = {}): EditableAward {
  return {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    title: "Ridge Corridor",
    awarded_amount: "100000.00",
    match_amount: 10000,
    match_posture: "partial",
    obligation_due_at: "2027-01-31T01:00:00.000Z",
    spending_status: "active",
    risk_flag: "none",
    notes: null,
    ...overrides,
  };
}

function openEditor(overrides: Partial<EditableAward> = {}, calendar: typeof PACIFIC | null = PACIFIC) {
  render(<AwardDetailsEditor award={award(overrides)} calendar={calendar} />);
  fireEvent.click(screen.getByText("Edit award"));
}

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save award" }));
const sent = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body as string);
const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

describe("AwardDetailsEditor", () => {
  it("shows both cents without losing digits in a large match", () => {
    openEditor({ awarded_amount: 900000.5, match_amount: "900719925474099.31" });
    expect(screen.getByLabelText("Award amount")).toHaveValue("900000.50");
    expect(screen.getByLabelText("Local match")).toHaveValue("900719925474099.31");
  });
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockResolvedValue(answer(200, { award: {} }));
    vi.stubGlobal("fetch", fetchMock);
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
  });

  it("stays folded until asked, then sends only the fields that changed", async () => {
    render(<AwardDetailsEditor award={award()} calendar={PACIFIC} />);
    expect(screen.queryByLabelText("Award amount")).toBeNull();
    fireEvent.click(screen.getByText("Edit award"));
    expect(screen.getByRole("button", { name: "Save award" })).toBeDisabled();

    type("Award amount", "110000");
    type("Local match", "12000");
    save();
    expect(await screen.findByRole("status")).toHaveTextContent("Award saved.");
    expect(sent()).toEqual({ awardedAmount: 110000, matchAmount: 12000, replaces: TERMS });
    expect(refreshMock).toHaveBeenCalled();
  });

  it("shows and sends the obligation date on the workspace's clock, and can clear it", async () => {
    openEditor();
    const due = screen.getByLabelText("Obligation due (America/Los_Angeles)");
    expect(due).toHaveValue("2027-01-30T17:00");
    type(/Obligation due/, "2027-02-26T17:00");
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toEqual({ obligationDueAt: "2027-02-27T01:00:00.000Z", replaces: { obligationDueAt: "2027-01-31T01:00:00.000Z" } });

    fireEvent.click(await screen.findByText("Edit award"));
    type(/Obligation due/, "");
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual({ obligationDueAt: null, replaces: { obligationDueAt: "2027-01-31T01:00:00.000Z" } });
  });

  it("offers no date to edit when the workspace time zone could not be read", () => {
    openEditor({}, null);
    expect(screen.queryByLabelText(/Obligation due/)).toBeNull();
    expect(screen.getByText(/time zone could not be read/)).toBeInTheDocument();
  });

  it.each([
    ["", "Enter the award amount. Use 0 for none."],
    ["110,00", "Give the award amount in dollars and cents, such as $1,250.50."],
    ["100.005", "Give the award amount to the cent"],
    ["-5", "The award amount cannot be less than zero."],
  ])("refuses %j as an amount and sends nothing", async (value, reason) => {
    openEditor();
    type("Award amount", value);
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(screen.getByLabelText("Award amount")).toHaveFocus();
    expect(screen.getByLabelText("Award amount")).toHaveAccessibleDescription(new RegExp(reason.slice(0, 20)));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks before saving an amount below claims, and repeats the claimed figure back", async () => {
    fetchMock.mockResolvedValueOnce(
      answer(409, {
        code: "amount_below_claims",
        error: "$80,000.00 is less than the $90,000.00 already claimed on this award.",
        claimedAmount: 90000,
      })
    );
    openEditor();
    type("Award amount", "80000");
    save();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("$80,000.00 is less than the $90,000.00");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save lower amount" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Award saved.");
    expect(sent(1)).toEqual({ awardedAmount: 80000, confirmedClaimedAmount: 90000, replaces: TERMS });
  });

  it("sends nothing more and keeps the typed amount when the lower amount is declined", async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: "amount_below_claims", error: "Below.", claimedAmount: 90000 }));
    openEditor();
    type("Award amount", "80000");
    save();
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.getByLabelText("Award amount")).toBeEnabled());
    expect(screen.getByLabelText("Award amount")).toHaveValue("80000");
    expect(screen.getByLabelText("Award amount")).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("moves the keyboard into the form when it opens, and back to Edit award after a save or Cancel", async () => {
    openEditor();
    expect(screen.getByLabelText("Award name")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Edit award")).toHaveFocus();
    fireEvent.click(screen.getByText("Edit award"));
    type("Award amount", "110000");
    save();
    await screen.findByRole("status");
    expect(screen.getByText("Edit award")).toHaveFocus();
  });

  it("shows what the save could not settle beside the result", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { award: {}, warning: "Claims on this award changed while you saved." }));
    openEditor();
    type("Award amount", "110000");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("Claims on this award changed while you saved.");
    expect(screen.getByRole("status")).toHaveTextContent("Award saved.");
  });

  it("says what each field showed when it opened, even after the page reloads", async () => {
    fetchMock.mockResolvedValue(answer(409, { error: "Changed." }));
    const { rerender } = render(<AwardDetailsEditor award={award()} calendar={PACIFIC} />);
    fireEvent.click(screen.getByText("Edit award"));
    type("Award amount", "110000");
    rerender(<AwardDetailsEditor award={award({ match_amount: 5 })} calendar={PACIFIC} />);
    save();
    await screen.findByRole("alert");
    expect(sent()).toEqual({ awardedAmount: 110000, replaces: TERMS });
  });

  it("keeps what was typed when the save is refused", async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { error: "The award was not changed.", details: "Reload the page." }));
    openEditor();
    type("Notes", "Amended by letter");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("The award was not changed. Reload the page.");
    expect(screen.getByLabelText("Notes")).toHaveValue("Amended by letter");
  });

  it("offers a closed award only what the route accepts, with the way to reopen it", async () => {
    openEditor({ spending_status: "fully_spent" });
    for (const label of ["Award amount", "Local match", "Matching funds", "Spending status"]) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    expect(screen.getByRole("link", { name: "reopen the award in Grants" })).toHaveAttribute(
      "href",
      "/grants#grants-awards-reimbursement"
    );
    type("Notes", "Audit letter filed");
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toEqual({ notes: "Audit letter filed", replaces: { notes: null } });
  });

  it("sends an award with saved conditions there for its money and dates", () => {
    openEditor({ latest_handoff_revision_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" });
    for (const label of ["Award amount", "Local match", /Obligation due/]) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    expect(screen.getByRole("link", { name: "Change amounts and dates in award conditions" })).toHaveAttribute(
      "href",
      "/grants/award-conditions?awardId=cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    );
    expect(screen.getByLabelText("Spending status")).toHaveValue("active");
  });
});
