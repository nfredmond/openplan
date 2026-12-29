import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import {
  FundingOpportunityDetailsEditor,
  type OpportunityDetails,
} from "@/components/grants/funding-opportunity-details-editor";

const OPPORTUNITY_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const details: OpportunityDetails = {
  status: "upcoming",
  title: "Safe Streets grant",
  agencyName: "USDOT",
  ownerLabel: null,
  cadenceLabel: "Annual",
  summary: "Planning grant.",
  solicitationNumber: null,
  submissionFormatNote: null,
  questionsDueAt: null,
};
const transport = vi.fn();

function reply(body: unknown, status = 200) {
  return { ok: status < 300, status, json: async () => body };
}
function savedRow(overrides: Record<string, unknown> = {}) {
  return {
    opportunity: {
      id: OPPORTUNITY_ID, workspace_id: WORKSPACE_ID, opportunity_status: "closed", title: "Safe Streets grant 2027",
      agency_name: "USDOT", owner_label: "Rosa Diaz", cadence_label: "Annual", summary: "Planning grant.", ...overrides,
    },
  };
}
function editor(props: Partial<Parameters<typeof FundingOpportunityDetailsEditor>[0]> = {}) {
  return (
    <FundingOpportunityDetailsEditor
      opportunityId={OPPORTUNITY_ID} workspaceId={WORKSPACE_ID} details={details} fromCatalog={false} isProposal={false} calendar={null} {...props}
    />
  );
}

beforeEach(() => {
  refresh.mockReset();
  transport.mockReset();
  vi.stubGlobal("fetch", transport);
});
afterEach(() => vi.unstubAllGlobals());

const CHICAGO = { timeZone: "America/Chicago", source: "workspace_setting" } as const;
const rfp: OpportunityDetails = {
  ...details,
  title: "On-call planning RFP",
  solicitationNumber: "RFP-2026-014",
  submissionFormatNote: "Portal upload, 20-page limit.",
  questionsDueAt: "2027-03-04T23:00:00.000Z",
};

describe("what the solicitation set", () => {
  it("is not offered on a grant", () => {
    render(editor({ details: rfp }));
    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.queryByLabelText("Solicitation number")).toBeNull();
    expect(screen.queryByLabelText("Format rules")).toBeNull();
    expect(screen.queryByLabelText(/^Questions due/)).toBeNull();
  });

  it("is shown and corrected on the workspace's clock, sending only what changed", async () => {
    transport.mockResolvedValue(reply(savedRow({
      solicitation_number: "RFP-2026-015", submission_format_note: rfp.submissionFormatNote, questions_due_at: "2027-03-05T21:30:00+00:00",
    })));
    render(editor({ details: rfp, isProposal: true, calendar: CHICAGO }));
    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.getByLabelText("Format rules")).toHaveValue("Portal upload, 20-page limit.");
    const due = screen.getByLabelText("Questions due (America/Chicago)");
    expect(due).toHaveValue("2027-03-04T17:00");
    fireEvent.change(due, { target: { value: "2027-03-05T15:30" } });
    fireEvent.change(screen.getByLabelText("Solicitation number"), { target: { value: " RFP-2026-015 " } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    await screen.findByText("Details saved.");
    expect(JSON.parse(transport.mock.calls[0][1].body)).toEqual({
      solicitationNumber: "RFP-2026-015",
      questionsDueAt: "2027-03-05T21:30:00.000Z",
      replaces: { questionsDueAt: rfp.questionsDueAt },
    });
    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.getByLabelText("Questions due (America/Chicago)")).toHaveValue("2027-03-05T15:30");
    expect(screen.getByLabelText("Solicitation number")).toHaveValue("RFP-2026-015");
  });

  it("is cleared by emptying the field, and kept after a save that did not touch it", async () => {
    transport.mockResolvedValue(reply(savedRow()));
    render(editor({ details: rfp, isProposal: true, calendar: CHICAGO }));
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Agency"), { target: { value: "City of Fresno" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await screen.findByText("Details saved.");
    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.getByLabelText("Questions due (America/Chicago)")).toHaveValue("2027-03-04T17:00");

    fireEvent.change(screen.getByLabelText("Questions due (America/Chicago)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
    expect(JSON.parse(transport.mock.calls[1][1].body)).toEqual({
      questionsDueAt: null, replaces: { questionsDueAt: rfp.questionsDueAt },
    });
    await screen.findByText("Details saved.");
  });

  it("replaces only the questions deadline it opened with, and keeps the typed one when that has changed", async () => {
    const error = "The questions deadline was changed after you opened this form. Saved questions deadline: Mar 8, 2027, 5:00 PM CST.";
    transport.mockResolvedValue(reply({ error }, 409));
    const { rerender } = render(editor({ details: rfp, isProposal: true, calendar: CHICAGO }));
    fireEvent.click(screen.getByText("Edit details"));
    const due = screen.getByLabelText("Questions due (America/Chicago)");
    fireEvent.change(due, { target: { value: "2027-03-05T15:30" } });
    // A colleague's date arrives with a page refresh while the form is open.
    rerender(editor({ details: { ...rfp, questionsDueAt: "2027-03-08T23:00:00.000Z" }, isProposal: true, calendar: CHICAGO }));
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    expect(JSON.parse(transport.mock.calls[0][1].body).replaces).toEqual({ questionsDueAt: rfp.questionsDueAt });
    expect(due).toHaveValue("2027-03-05T15:30");
  });

  it("refuses a time the clocks skip and keeps what was typed", () => {
    render(editor({ details: rfp, isProposal: true, calendar: CHICAGO }));
    fireEvent.click(screen.getByText("Edit details"));
    const due = screen.getByLabelText("Questions due (America/Chicago)");
    fireEvent.change(due, { target: { value: "2027-03-14T02:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The clocks skip that time in America/Chicago.");
    expect(due).toHaveValue("2027-03-14T02:30");
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("funding opportunity details editor", () => {
  it("sends only the changed fields and reopens on the saved values", async () => {
    transport.mockResolvedValue(reply(savedRow()));
    const { rerender } = render(editor());
    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.getByRole("button", { name: "Save details" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "closed" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: " Safe Streets grant 2027 " } });
    fireEvent.change(screen.getByLabelText("Lead contact"), { target: { value: "Rosa Diaz" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    await screen.findByText("Details saved.");
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(`/api/funding-opportunities/${OPPORTUNITY_ID}`);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ status: "closed", title: "Safe Streets grant 2027", ownerLabel: "Rosa Diaz" });
    expect(refresh).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.getByLabelText("Status")).toHaveValue("closed");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // A newer page (the decision form has since marked it awarded) wins over the last save.
    rerender(editor({ details: { ...details, status: "awarded" } }));
    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.getByLabelText("Status")).toHaveValue("awarded");
  });

  it("clears an emptied field but never the title", async () => {
    transport.mockResolvedValue(reply(savedRow({ agency_name: null })));
    render(editor());
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a title.");
    expect(transport).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: details.title } });
    fireEvent.change(screen.getByLabelText("Agency"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await screen.findByText("Details saved.");
    expect(JSON.parse(transport.mock.calls[0][1].body)).toEqual({ agencyName: null });
  });

  it("keeps the typed text when the save is refused", async () => {
    transport.mockResolvedValue(reply({ error: "Workspace access denied" }, 403));
    render(editor());
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Construction grant." } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Workspace access denied");
    expect(screen.getByLabelText("Summary")).toHaveValue("Construction grant.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save details" })).toBeEnabled());
    expect(refresh).not.toHaveBeenCalled();
  });

  // Saving unmounts the form and the button that had focus. Focus fell to the
  // page body, so a keyboard user started again from the top of a long page.
  it("returns focus to Edit details after a save and after Cancel", async () => {
    transport.mockResolvedValue(reply(savedRow()));
    render(editor());
    const summary = screen.getByText("Edit details");
    const focus = vi.spyOn(summary, "focus");
    fireEvent.click(summary);
    fireEvent.change(screen.getByLabelText("Lead contact"), { target: { value: "Rosa Diaz" } });
    fireEvent.submit(screen.getByRole("button", { name: "Save details" }).closest("form")!);
    await screen.findByText("Details saved.");
    expect(focus).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Edit details")).toBe(summary);

    fireEvent.click(summary);
    expect(focus).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(focus).toHaveBeenCalledTimes(2);
  });

  // The catalog matches a program by the opportunity's title alone. Renamed,
  // this record drops off and the program can be tracked for its project twice.
  // The words are about this record: tracked for a second project, the program
  // still shows as tracked, so "will stop showing it as tracked" was untrue.
  it("warns that a renamed opportunity drops off its catalog program", () => {
    const warning = "With a new title, the catalog will no longer count this opportunity as Safe Streets Grant.";
    const { unmount } = render(editor({ catalogProgramName: "Safe Streets Grant" }));
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Agency"), { target: { value: "State DOT" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: " safe streets GRANT " } });
    expect(screen.queryByText(warning)).toBeNull();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Truck route update" } });
    expect(screen.getByText(warning)).toBeInTheDocument();
    unmount();

    render(editor());
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Truck route update" } });
    expect(screen.queryByText(/catalog will no longer count/)).toBeNull();
  });

  it("warns that a renamed catalog program loses its template start", () => {
    const warning = /pick the application template by hand/;
    const { unmount } = render(editor({ fromCatalog: true }));
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Lead contact"), { target: { value: "Rosa Diaz" } });
    expect(screen.queryByText(warning)).toBeNull();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Safe Streets 2027" } });
    expect(screen.getByText(warning)).toBeInTheDocument();
    unmount();

    render(editor());
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Safe Streets 2027" } });
    expect(screen.queryByText(warning)).toBeNull();
  });
});
