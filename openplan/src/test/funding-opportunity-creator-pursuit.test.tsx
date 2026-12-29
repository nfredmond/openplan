import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";

const fetchMock = vi.fn();

function submittedBody(): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(String(init.body));
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue({
    ok: true,
    status: 201,
    json: async () => ({ opportunityId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
  } as unknown as Response);
});

afterEach(() => {
  fetchMock.mockReset();
  refreshMock.mockReset();
  vi.unstubAllGlobals();
});

describe("FundingOpportunityCreator pursuit-kind selector", () => {
  it("defaults to a grant application and submits pursuitKind grant with no solicitation field", async () => {
    render(<FundingOpportunityCreator programs={[]} projects={[]} calendar={null} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));

    const kindSelect = screen.getByLabelText("Opportunity type") as HTMLSelectElement;
    expect(kindSelect.value).toBe("grant");
    // The solicitation input only exists for proposals.
    expect(screen.queryByLabelText(/Solicitation number/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Opportunity name"), {
      target: { value: "2027 ATP cycle call" },
    });
    // The submit lives on the last step of the flow.
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = submittedBody();
    expect(body.pursuitKind).toBe("grant");
    expect(body.solicitationNumber).toBeUndefined();
  });

  it("reveals what the solicitation sets for a proposal and submits it on the workspace's clock", async () => {
    render(<FundingOpportunityCreator programs={[]} projects={[]} calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));

    fireEvent.change(screen.getByLabelText("Opportunity type"), { target: { value: "proposal" } });
    fireEvent.change(screen.getByLabelText("Opportunity name"), {
      target: { value: "On-call planning services RFP" },
    });

    // Choosing "proposal" opens a step a grant never sees.
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.change(screen.getByLabelText(/Solicitation number/), {
      target: { value: "RFP-2026-014" },
    });
    fireEvent.change(screen.getByLabelText(/Format rules/), { target: { value: " 20-page limit " } });
    fireEvent.change(screen.getByLabelText("Questions due (America/Chicago)"), { target: { value: "2027-03-04T17:00" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = submittedBody();
    expect(body.pursuitKind).toBe("proposal");
    expect(body.solicitationNumber).toBe("RFP-2026-014");
    expect(body.submissionFormatNote).toBe("20-page limit");
    expect(body.questionsDueAt).toBe("2027-03-04T23:00:00.000Z");
  });

  it("does not carry a solicitation number back to a grant after a change of mind", async () => {
    // The path no test covered until a surviving mutation pointed at it:
    // pick proposal, type the number, go BACK, switch to grant. The value is
    // still in flow state, and only the payload's pursuit-kind guard stops it
    // being written against a grant — which has no solicitation to answer.
    render(<FundingOpportunityCreator programs={[]} projects={[]} calendar={null} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));

    fireEvent.change(screen.getByLabelText("Opportunity type"), {
      target: { value: "proposal" },
    });
    fireEvent.change(screen.getByLabelText("Opportunity name"), {
      target: { value: "Changed my mind" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.change(screen.getByLabelText(/Solicitation number/), {
      target: { value: "RFP-2026-014" },
    });
    fireEvent.change(screen.getByLabelText(/Format rules/), { target: { value: "20-page limit" } });
    fireEvent.change(screen.getByLabelText(/^Questions due/), { target: { value: "2027-03-04T17:00" } });

    fireEvent.click(screen.getByRole("button", { name: /^Back/ }));
    fireEvent.change(screen.getByLabelText("Opportunity type"), {
      target: { value: "grant" },
    });

    // The solicitation step is gone again, so this is two steps now.
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = submittedBody();
    expect(body.pursuitKind).toBe("grant");
    for (const key of ["solicitationNumber", "submissionFormatNote", "questionsDueAt"]) expect(key in body, key).toBe(false);
  });

  // The three dates were read on the browser's clock while every screen shows
  // the workspace's: a 5 p.m. Central deadline typed in Los Angeles was saved,
  // and then shown, as 7 p.m. Central.
  it.each([
    ["the workspace's clock", { timeZone: "America/Chicago", source: "workspace_setting" } as const, "America/Chicago", "2027-03-04T23:00:00.000Z"],
    ["UTC, said out loud, without a workspace zone", { timeZone: "UTC", source: "utc_fallback" } as const, "UTC, no workspace time zone set", "2027-03-04T17:00:00.000Z"],
    ["UTC, said out loud, when the calendar could not be read", null, "UTC, workspace calendar unavailable", "2027-03-04T17:00:00.000Z"],
  ])("reads the dates on %s and names it beside each field", async (_name, calendar, zone, closesAt) => {
    render(<FundingOpportunityCreator programs={[]} projects={[]} calendar={calendar} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));
    fireEvent.change(screen.getByLabelText("Opportunity name"), { target: { value: "Safe streets call" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));

    expect(screen.getByLabelText(`Opens (${zone})`)).toBeInTheDocument();
    expect(screen.getByLabelText(`Decision expected (${zone})`)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(`Closes (${zone})`), { target: { value: "2027-03-04T17:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = submittedBody();
    expect(body.closesAt).toBe(closesAt);
    expect("opensAt" in body).toBe(false);
  });

  it("refuses a closing before the opening beside the closing field, and keeps the entry", async () => {
    render(<FundingOpportunityCreator programs={[]} projects={[]} calendar={null} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));
    fireEvent.change(screen.getByLabelText("Opportunity name"), { target: { value: "Backwards call" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.change(screen.getByLabelText(/^Opens/), { target: { value: "2027-05-01T09:00" } });
    fireEvent.change(screen.getByLabelText(/^Closes/), { target: { value: "2027-04-01T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));
    expect((await screen.findAllByText("Applications close before they open. Check both dates.")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/^Closes/)).toHaveValue("2027-04-01T09:00");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^Closes/), { target: { value: "2027-06-01T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("trims the solicitation number rather than storing the spaces", async () => {
    render(<FundingOpportunityCreator programs={[]} projects={[]} calendar={null} />);
    fireEvent.click(screen.getByTestId("funding-opportunity-creator-open"));

    fireEvent.change(screen.getByLabelText("Opportunity type"), {
      target: { value: "proposal" },
    });
    fireEvent.change(screen.getByLabelText("Opportunity name"), {
      target: { value: "Padded number" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.change(screen.getByLabelText(/Solicitation number/), {
      target: { value: "  RFP-2026-014  " },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Log the opportunity" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(submittedBody().solicitationNumber).toBe("RFP-2026-014");
  });
});
