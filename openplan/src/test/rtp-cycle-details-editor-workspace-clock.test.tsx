import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { RtpCycleDetailsEditor } from "@/components/rtp/rtp-cycle-details-editor";

afterEach(() => vi.unstubAllGlobals());

/**
 * The plan's pages show the review dates on the workspace's calendar. The form
 * read and wrote them on the browser's, so 11 p.m. on June 15 typed in one zone
 * could be shown as June 16.
 */
describe("the review times in the plan details form", () => {
  it("shows and saves them on the workspace clock, and names it", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <RtpCycleDetailsEditor
        rtpCycleId="rtp-1" initialTitle="Plan" initialGeographyLabel={null} initialHorizonStartYear={null}
        initialHorizonEndYear={null} initialFinancialBasisYear={null} initialAnnualInflationRate={null} initialAdoptionTargetDate="2026-10-01"
        initialPublicReviewOpenAt="2026-05-01T15:00:00+00:00" initialPublicReviewCloseAt={null}
        initialSummary={null} initialAnchorLatitude={null} initialAnchorLongitude={null} calendar={{ timeZone: "America/Denver", source: "workspace_setting" }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    expect(screen.getByLabelText("Public review opens (America/Denver)")).toHaveValue("2026-05-01T09:00");

    fireEvent.change(screen.getByLabelText("Public review closes (America/Denver)"), { target: { value: "2026-06-15T23:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    // Only the window is sent. The adoption date was not touched here.
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      publicReviewOpenAt: "2026-05-01T15:00:00+00:00",
      publicReviewCloseAt: "2026-06-16T05:00:00.000Z",
      replaces: { publicReviewOpenAt: "2026-05-01T15:00:00+00:00", publicReviewCloseAt: null },
    });
  });
});

describe("the plan details form while the page changes under it", () => {
  const editor = (timeZone: string, title = "Plan") => (
    <RtpCycleDetailsEditor
      rtpCycleId="rtp-1" initialTitle={title} initialGeographyLabel={null} initialHorizonStartYear={null}
      initialHorizonEndYear={null} initialFinancialBasisYear={null} initialAnnualInflationRate={null} initialAdoptionTargetDate={null}
      initialPublicReviewOpenAt="2026-05-01T15:00:37+00:00" initialPublicReviewCloseAt="2026-06-01T15:00:00+00:00"
      initialSummary={null} initialAnchorLatitude={null} initialAnchorLongitude={null} calendar={{ timeZone, source: "workspace_setting" }}
    />
  );

  it("reads a typed time on the clock it was shown on", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(editor("America/Denver"));
    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    // Someone changes the workspace time zone, and the page reloads its data.
    rerender(editor("America/New_York"));
    fireEvent.change(screen.getByLabelText("Public review closes (America/Denver)"), { target: { value: "2026-06-15T23:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      // The opening time was not touched, so it goes back to the second as stored.
      publicReviewOpenAt: "2026-05-01T15:00:37+00:00",
      publicReviewCloseAt: "2026-06-16T05:00:00.000Z",
      replaces: { publicReviewOpenAt: "2026-05-01T15:00:37+00:00", publicReviewCloseAt: "2026-06-01T15:00:00+00:00" },
    });
  });

  it("returns the keyboard to the button that opened it after a save", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    render(editor("America/Denver"));
    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    expect(screen.getByLabelText("Plan title")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Plan title"), { target: { value: "Corrected" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save details" })); });
    expect(await screen.findByRole("button", { name: "Edit plan details" })).toHaveFocus();
  });

  it("says the details were saved, until the form opens again, and nothing after a cancel", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    render(editor("America/Denver"));
    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    fireEvent.change(screen.getByLabelText("Plan title"), { target: { value: "Corrected" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/^Saved\.$/);

    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("says the save failed when the answer cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 502 })));
    render(editor("America/Denver"));
    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    fireEvent.change(screen.getByLabelText("Plan title"), { target: { value: "Corrected" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The plan details were not saved. Try again.");
    expect(screen.getByLabelText("Plan title")).toHaveValue("Corrected");
  });
});

describe("an answer the plan details form cannot save", () => {
  function openForm() {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <RtpCycleDetailsEditor
        rtpCycleId="rtp-1" initialTitle="Plan" initialGeographyLabel={null} initialHorizonStartYear={2026}
        initialHorizonEndYear={2050} initialFinancialBasisYear={null} initialAnnualInflationRate={null} initialAdoptionTargetDate={null}
        initialPublicReviewOpenAt="2026-05-01T15:00:00+00:00" initialPublicReviewCloseAt="2026-06-01T15:00:00+00:00"
        initialSummary={null} initialAnchorLatitude={null} initialAnchorLongitude={null} calendar={{ timeZone: "America/Denver", source: "workspace_setting" }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    return fetchMock;
  }

  it.each([
    ["Public review closes (America/Denver)", "2026-04-01T09:00", "The review must close after it opens."],
    ["Public review closes (America/Denver)", "", "Enter when public review opens and when it closes, or leave both blank."],
    ["Horizon end year", "2020", "The last year cannot come before the first year."],
    ["Map pin latitude", "139", "Enter a number between -90 and 90."],
  ])("says so at %s (%s) and moves there", (label, value, message) => {
    const fetchMock = openForm();
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "Typed text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    const input = screen.getByLabelText(label);
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription(message);
    expect(input).toBeInvalid();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByLabelText("Summary")).toHaveValue("Typed text");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves a corrected title without sending dates it did not change", async () => {
    const fetchMock = openForm();
    fireEvent.change(screen.getByLabelText("Plan title"), { target: { value: "Corrected" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ title: "Corrected", replaces: { title: "Plan" } });
  });
});

describe("the inflation rate in the plan details form", () => {
  function openForm(rate: number | null, financialOnly = false) {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <RtpCycleDetailsEditor
        rtpCycleId="rtp-1" initialTitle="Plan" initialGeographyLabel={null} initialHorizonStartYear={null} initialHorizonEndYear={null}
        financialOnly={financialOnly} initialFinancialBasisYear={null} initialAnnualInflationRate={rate} initialAdoptionTargetDate={null}
        initialPublicReviewOpenAt={null} initialPublicReviewCloseAt={null} initialSummary={null} initialAnchorLatitude={null} initialAnchorLongitude={null} calendar={null}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: financialOnly ? "Edit base year and inflation" : "Edit plan details" }));
    return fetchMock;
  }
  const rateBox = () => screen.getByLabelText("Annual inflation rate (%)");
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save details" }));

  it("saves only financial settings from the ledger", async () => {
    const request = openForm(0.02, true);
    expect(screen.queryByLabelText("Plan title")).toBeNull();
    fireEvent.change(rateBox(), { target: { value: "2.125" } });
    fireEvent.change(screen.getByLabelText("Base year for costs"), { target: { value: "2025" } });
    save();
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(JSON.parse(String(request.mock.calls[0][1].body))).toEqual({
      financialBasisYear: 2025, annualInflationRate: 0.02125, replaces: { financialBasisYear: null, annualInflationRate: 0.02 },
    });
  });

  it("marks and focuses its own year box while the Overview form is open too", () => {
    const request = openForm(0.02);
    openForm(0.02, true);
    const inputs = screen.getAllByLabelText("Base year for costs");
    expect(inputs).toHaveLength(2);
    const [overview, financial] = inputs;
    expect(new Set([...document.querySelectorAll("[id]")].map((element) => element.id)).size).toBe(document.querySelectorAll("[id]").length);
    fireEvent.change(financial, { target: { value: "1500" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save details" })[1]);
    expect(financial).toHaveFocus();
    expect(financial).toBeInvalid();
    expect(financial).toHaveAccessibleDescription("Enter a year between 1900 and 2200.");
    expect(overview).not.toBeInvalid();
    expect(request).not.toHaveBeenCalled();
  });

  it("suggests no rate, and saves a typed percent as the fraction the plan stores", async () => {
    const fetchMock = openForm(null);
    expect(rateBox()).toHaveValue("");
    expect(rateBox()).not.toHaveAttribute("placeholder");
    fireEvent.change(rateBox(), { target: { value: "3.5" } });
    fireEvent.change(screen.getByLabelText("Base year for costs"), { target: { value: "2026" } });
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      financialBasisYear: 2026, annualInflationRate: 0.035, replaces: { financialBasisYear: null, annualInflationRate: null },
    });
  });

  it("shows a saved rate as a percent, keeps a zero, and leaves an untouched one out of the save", async () => {
    const fetchMock = openForm(0.0275);
    expect(rateBox()).toHaveValue("2.75");
    fireEvent.change(rateBox(), { target: { value: "0" } });
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      annualInflationRate: 0, replaces: { annualInflationRate: 0.0275 },
    });
  });

  it.each(["101", "-2", "2.5%", "."])("refuses %s beside the box and keeps it", (value) => {
    const fetchMock = openForm(null);
    fireEvent.change(rateBox(), { target: { value } });
    save();
    expect(rateBox()).toHaveAccessibleDescription("Enter a percent from 0 to 100, such as 2.5, with up to three decimals.");
    expect(rateBox()).toHaveValue(value);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
