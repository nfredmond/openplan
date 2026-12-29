import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MeasureFundPanel, measurePeriodEdit, type MeasurePanelPeriod } from "@/components/measures/measure-fund-panel";
import { buildMeasureReceiptLedger } from "@/lib/measures/receipts";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

/**
 * Pressing Save beside a recorded receipt, without typing, used to erase its
 * amount, date and source and answer "Receipt recorded." The rows go through
 * the real ledger builder, so the panel is drawn from what the product reads.
 */
const REPORTED = "11111111-1111-4111-8111-111111111111";
const UNREPORTED = "22222222-2222-4222-8222-222222222222";

type Row = {
  id: string;
  period_label: string;
  fiscal_year_label: string;
  period_start: string;
  period_end: string;
  received_amount: string | null;
  received_on?: string | null;
  receipt_source_note?: string | null;
  forecast_amount?: string | null;
  forecast_basis_note?: string | null;
};

const ROWS: Row[] = [
  {
    id: REPORTED,
    period_label: "FY26 Q1",
    fiscal_year_label: "FY26",
    period_start: "2025-07-01",
    period_end: "2025-09-30",
    received_amount: "50000.00",
    received_on: "2025-10-20",
    receipt_source_note: "Treasurer's remittance advice",
  },
  {
    id: UNREPORTED,
    period_label: "FY26 Q2",
    fiscal_year_label: "FY26",
    period_start: "2025-10-01",
    period_end: "2025-12-31",
    received_amount: null,
  },
];

function panelProps(rows: Row[], allocation: Partial<Pick<MeasurePanelPeriod, "allocationRowCount" | "allocation" | "undistributed">> = {}) {
  const result = buildMeasureReceiptLedger({ periodRead: { ok: true, periods: rows } });
  if (!result.ok) throw new Error("fixture ledger failed");
  const periods: MeasurePanelPeriod[] = result.ledger.lines.map((line) => {
    const row = rows.find((candidate) => candidate.id === line.periodId);
    return {
      id: line.periodId ?? "",
      periodLabel: line.periodLabel,
      fiscalYearLabel: line.fiscalYearLabel,
      periodStart: line.periodStart,
      periodEnd: line.periodEnd,
      receivedAmount: line.receivedAmount,
      receivedOn: line.receivedOn,
      receiptSourceNote: row?.receipt_source_note ?? null,
      forecastAmount: line.forecastAmount,
      forecastBasisNote: row?.forecast_basis_note ?? null,
      varianceAmount: line.varianceAmount,
      allocationRowCount: 0,
      undistributed: [],
      allocation: { available: true, vintageDependentCategoryLabels: [] },
      ...allocation,
    };
  });
  return { ledger: result.ledger, periods };
}

function renderPanel(rows: Row[] = ROWS, canWrite = true, workspaceCalendar: WorkspaceCalendar | null = null) {
  const send = vi.fn(async () => new Response(JSON.stringify({ period: {} }), { status: 200 }));
  vi.stubGlobal("fetch", send);
  const view = render(
    <MeasureFundPanel measureId="m" currencyCode="USD" canWrite={canWrite} workspaceCalendar={workspaceCalendar} {...panelProps(rows)} />
  );
  /** What a server refresh does: the same panel, drawn again from newly read rows. */
  const refreshWith = (next: Row[]) =>
    view.rerender(<MeasureFundPanel measureId="m" currencyCode="USD" canWrite={canWrite} {...panelProps(next)} />);
  return { send, view, refreshWith };
}

const REFUSAL = "Recorded deductions fix the start date and fiscal year. Review the allocation before changing either.";

function sentBody(send: ReturnType<typeof vi.fn>) {
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/measures/m/periods");
  return { method: init.method, body: JSON.parse(String(init.body)) as Record<string, unknown> };
}

function openEdit(label: string) {
  fireEvent.click(screen.getByRole("button", { name: `Edit ${label}` }));
  return within(screen.getByRole("form", { name: `Edit ${label}` }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a recorded receipt cannot be erased by an empty Save", () => {
  it("shows the recorded amount, date and source as text, with no inputs in the rows", () => {
    renderPanel();

    const row = screen.getByText("FY26 Q1").closest("tr") as HTMLElement;
    expect(within(row).getByText("$50,000.00")).toBeInTheDocument();
    for(const day of ["Jul 1, 2025","Sep 30, 2025","Received Oct 20, 2025"])expect(within(row).getByText(day)).toHaveClass("whitespace-nowrap");
    expect(within(row).getByText("Treasurer's remittance advice")).toBeInTheDocument();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("opens on the saved values and will not save until something changes", () => {
    const { send } = renderPanel();
    const form = openEdit("FY26 Q1");

    expect(form.getByLabelText("Amount received")).toHaveValue("50000");
    expect(form.getByLabelText("Date received")).toHaveValue("2025-10-20");
    expect(form.getByLabelText("Receipt source")).toHaveValue("Treasurer's remittance advice");

    const save = form.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Edit FY26 Q1" }));
    expect(send).not.toHaveBeenCalled();
  });

  it("will not send a blanked amount, and says how to remove the receipt instead", () => {
    const { send } = renderPanel();
    const form = openEdit("FY26 Q1");

    fireEvent.change(form.getByLabelText("Amount received"), { target: { value: "" } });

    expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(form.getByRole("status").textContent).toContain("mark it as not reported");
    fireEvent.submit(screen.getByRole("form", { name: "Edit FY26 Q1" }));
    expect(send).not.toHaveBeenCalled();
    // The typed state is kept: the other fields still hold the saved values.
    expect(form.getByLabelText("Date received")).toHaveValue("2025-10-20");
  });

  it("sends only the date when only the date changed, so the amount and source survive", async () => {
    const { send } = renderPanel();
    const form = openEdit("FY26 Q1");

    fireEvent.change(form.getByLabelText("Date received"), { target: { value: "2025-10-27" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send)).toEqual({ method: "PATCH", body: { periodId: REPORTED, receivedOn: "2025-10-27" } });
  });

  it("treats the same figure typed another way as unchanged", () => {
    renderPanel();
    const form = openEdit("FY26 Q1");

    fireEvent.change(form.getByLabelText("Amount received"), { target: { value: "50000.00" } });
    expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("records zero as an amount, and shows a recorded zero as zero", async () => {
    const { send } = renderPanel();
    const form = openEdit("FY26 Q2");

    fireEvent.change(form.getByLabelText("Amount received"), { target: { value: "0" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).body).toEqual({ periodId: UNREPORTED, receivedAmount: "0" });

    cleanup();
    renderPanel([ROWS[0], { ...ROWS[1], received_amount: "0.00" }], false);
    const row = screen.getByText("FY26 Q2").closest("tr") as HTMLElement;
    expect(within(row).getByText("$0.00")).toBeInTheDocument();
    expect(within(row).queryByText("Not reported")).toBeNull();
  });

  it("asks for an amount before it will save a date on an unreported period", () => {
    const { send } = renderPanel();
    const form = openEdit("FY26 Q2");

    fireEvent.change(form.getByLabelText("Date received"), { target: { value: "2026-01-20" } });

    expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(form.getByRole("status")).toHaveTextContent("Enter the amount received.");
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps the typed values and shows the refusal when the save is refused", async () => {
    const send = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: REFUSAL }), { status: 409 })
    );
    renderPanel();
    vi.stubGlobal("fetch", send);
    const form = openEdit("FY26 Q1");

    fireEvent.change(form.getByLabelText("Amount received"), { target: { value: "51000" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    expect(await form.findByRole("alert")).toHaveTextContent("Recorded deductions fix the start date");
    expect(form.getByLabelText("Amount received")).toHaveValue("51000");
  });
});

/**
 * A save answers before the page has read the rows again, and another
 * administrator's edit can arrive the same way while the form is open. The
 * form compares what was typed with the period as it opened, so a newly read
 * figure cannot make an untouched box count as a change.
 */
describe("a refresh that lands while the form is open", () => {
  const Q1_RESAVED: Row[] = [{ ...ROWS[0], received_amount: "60000.00" }, ROWS[1]];

  it("does not send the amount the form opened on back over a newer saved amount", async () => {
    const { send, refreshWith } = renderPanel();
    const form = openEdit("FY26 Q1");
    expect(form.getByLabelText("Amount received")).toHaveValue("50000");

    refreshWith(Q1_RESAVED);
    const row = screen.getByRole("button", { name: "Edit FY26 Q1" }).closest("tr") as HTMLElement;
    expect(within(row).getByText("$60,000.00")).toBeInTheDocument();

    fireEvent.change(form.getByLabelText("Receipt source"), { target: { value: "State remittance advice" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).body).toEqual({ periodId: REPORTED, receiptSourceNote: "State remittance advice" });
  });

  it("still has nothing to save when the planner typed nothing", () => {
    const { send, refreshWith } = renderPanel();
    const form = openEdit("FY26 Q1");

    refreshWith(Q1_RESAVED);

    expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Edit FY26 Q1" }));
    expect(send).not.toHaveBeenCalled();
  });

  it("still sends an amount the planner changed", async () => {
    const { send, refreshWith } = renderPanel();
    const form = openEdit("FY26 Q1");

    refreshWith(Q1_RESAVED);
    fireEvent.change(form.getByLabelText("Amount received"), { target: { value: "$61,000" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).body).toEqual({ periodId: REPORTED, receivedAmount: "61000" });
  });
});

describe("the edit form shows only its own outcome", () => {
  it("does not show one period's refusal in another period's form", async () => {
    const send = vi.fn(async () => new Response(JSON.stringify({ error: REFUSAL }), { status: 409 }));
    renderPanel();
    vi.stubGlobal("fetch", send);
    const first = openEdit("FY26 Q1");
    fireEvent.change(first.getByLabelText("Amount received"), { target: { value: "51000" } });
    fireEvent.click(first.getByRole("button", { name: "Save" }));
    expect(await first.findByRole("alert")).toHaveTextContent("Recorded deductions");

    fireEvent.click(first.getByRole("button", { name: "Cancel" }));
    const second = openEdit("FY26 Q2");

    expect(second.queryByRole("alert")).toBeNull();
    // The last outcome is still on the page, once, outside the form.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("does not show one period's saved message in another period's form", async () => {
    renderPanel();
    const first = openEdit("FY26 Q1");
    fireEvent.change(first.getByLabelText("Amount received"), { target: { value: "51000" } });
    fireEvent.click(first.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("FY26 Q1 saved.")).toBeInTheDocument();

    const second = openEdit("FY26 Q2");

    expect(second.queryByText("FY26 Q1 saved.")).toBeNull();
    expect(screen.getAllByText("FY26 Q1 saved.")).toHaveLength(1);
  });

  it("shows an allocation's outcome outside the form, though the form had its own refusal", async () => {
    const send = vi.fn(async (url: string) =>
      url.endsWith("/allocate")
        ? new Response(JSON.stringify({}), { status: 200 })
        : new Response(JSON.stringify({ error: REFUSAL }), { status: 409 })
    );
    renderPanel();
    vi.stubGlobal("fetch", send);
    const form = openEdit("FY26 Q1");
    fireEvent.change(form.getByLabelText("Amount received"), { target: { value: "51000" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Recorded deductions");

    // The button's words may wrap, so a narrow phone never cuts them off.
    expect(screen.getByRole("button", { name: "Apply the ordinance" })).toHaveClass("whitespace-normal", "max-w-full");
    fireEvent.click(screen.getByRole("button", { name: "Apply the ordinance" }));

    expect(await screen.findByText("Period allocated from the ordinance rule in force.")).toBeInTheDocument();
    expect(form.queryByText("Period allocated from the ordinance rule in force.")).toBeNull();
    expect(form.queryByRole("alert")).toBeNull();
    // What was typed in the form is kept.
    expect(form.getByLabelText("Amount received")).toHaveValue("51000");
  });

  it("holds Edit while a save is in flight, so its answer cannot close another form", async () => {
    let answer: (response: Response) => void = () => {};
    const send = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
    renderPanel();
    vi.stubGlobal("fetch", send);
    const form = openEdit("FY26 Q1");
    fireEvent.change(form.getByLabelText("Amount received"), { target: { value: "51000" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Edit FY26 Q2" })).toBeDisabled());
    answer(new Response(JSON.stringify({ period: {} }), { status: 200 }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit FY26 Q2" })).toBeEnabled());
  });
});

describe("removing a receipt is its own confirmed step", () => {
  it("offers it only where a receipt is recorded", () => {
    renderPanel();
    expect(openEdit("FY26 Q2").queryByRole("button", { name: "Mark as not reported" })).toBeNull();
    expect(openEdit("FY26 Q1").getByRole("button", { name: "Mark as not reported" })).toBeInTheDocument();
  });

  it("sends nothing when the planner keeps the receipt", async () => {
    const { send } = renderPanel();
    fireEvent.click(openEdit("FY26 Q1").getByRole("button", { name: "Mark as not reported" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Mark FY26 Q1 as not reported?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep the receipt" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(send).not.toHaveBeenCalled();
  });

  it("clears the amount only after the planner confirms", async () => {
    const { send } = renderPanel();
    fireEvent.click(openEdit("FY26 Q1").getByRole("button", { name: "Mark as not reported" }));

    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark as not reported" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).body).toEqual({ periodId: REPORTED, receivedAmount: null, receiptSourceNote: null });
  });
});

describe("opening a period", () => {
  function openForm() {
    const { send } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Open a period" }));
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type("Period name", "FY26 Q3");
    type("Fiscal year", "FY2026");
    type("Starts", "2026-01-01");
    type("Ends", "2026-03-31");
    return { type, send };
  }

  it("says why a forecast below zero cannot be saved, and sends nothing", () => {
    const { type, send } = openForm();
    expect(screen.queryByText(/The forecast cannot/)).toBeNull();
    type("Adopted forecast", "-5");
    expect(screen.getByText("The forecast cannot be less than zero.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open the period" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Open a period" }));
    expect(send).not.toHaveBeenCalled();
    type("Adopted forecast", "0");
    expect(screen.queryByText(/The forecast cannot/)).toBeNull();
  });

  // Enter submits a form through its submit button. The fields once sat in a div with neither.
  it("submits as a form, so Enter opens the period", async () => {
    const { send } = openForm();
    const form = screen.getByRole("form", { name: "Open a period" });
    expect(within(form).getByRole("button", { name: "Open the period" })).toHaveAttribute("type", "submit");
    fireEvent.submit(form);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });
});

describe("the agency can enter its own adopted forecast", () => {
  it("saves a forecast without touching the receipt", async () => {
    const { send } = renderPanel();
    const form = openEdit("FY26 Q1");

    fireEvent.change(form.getByLabelText("Adopted forecast"), { target: { value: "60000" } });
    fireEvent.change(form.getByLabelText("Forecast source"), { target: { value: "Adopted budget, June 2025" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).body).toEqual({
      periodId: REPORTED,
      forecastAmount: "60000",
      forecastBasisNote: "Adopted budget, June 2025",
    });
  });

  it("shows the difference once both figures are recorded", () => {
    renderPanel([{ ...ROWS[0], forecast_amount: "60000.00", forecast_basis_note: "Adopted budget, June 2025" }, ROWS[1]]);

    const row = screen.getByText("FY26 Q1").closest("tr") as HTMLElement;
    expect(within(row).getByText("$60,000.00")).toBeInTheDocument();
    expect(within(row).getByText("Adopted budget, June 2025")).toBeInTheDocument();
    expect(within(row).getByText("$10,000.00 under forecast")).toBeInTheDocument();
    expect(screen.getByText(/Against the agency.s own adopted forecast: -\$10,000\.00 across 1 of 2 periods/)).toBeInTheDocument();
  });

  it("never offers a figure of its own", () => {
    renderPanel();
    const forecast = openEdit("FY26 Q2").getByLabelText("Adopted forecast");
    expect(forecast).toHaveValue("");
    expect(forecast).not.toHaveAttribute("placeholder");
  });

  it("sends a forecast with a new period, and leaves it out when blank", async () => {
    const { send } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Open a period" }));
    fireEvent.change(screen.getByLabelText("Period name"), { target: { value: "FY26 Q3" } });
    fireEvent.change(screen.getByLabelText("Fiscal year"), { target: { value: "FY26" } });
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("Ends"), { target: { value: "2026-03-31" } });
    fireEvent.change(screen.getByLabelText("Adopted forecast"), { target: { value: "$61,000" } });
    fireEvent.click(screen.getByRole("button", { name: "Open the period" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send)).toEqual({
      method: "POST",
      body: {
        periodLabel: "FY26 Q3",
        fiscalYearLabel: "FY26",
        periodStart: "2026-01-01",
        periodEnd: "2026-03-31",
        forecastAmount: "61000",
      },
    });
  });
});

describe("what an edit sends", () => {
  const period = panelProps(ROWS).periods[0];
  const saved = { amount: "50000", on: "2025-10-20", note: "Treasurer's remittance advice", forecast: "", forecastNote: "" };

  it("is nothing when nothing changed", () => {
    expect(measurePeriodEdit(period, saved)).toEqual({ changes: null, problem: null });
  });

  it("never carries a blank amount, whatever else was typed", () => {
    const unreported = panelProps(ROWS).periods[1];
    for (const amount of ["", "   "]) {
      for (const target of [period, unreported]) {
        for (const rest of [{}, { on: "", note: "" }, { note: "A new source" }, { forecast: "60000" }]) {
          const edit = measurePeriodEdit(target, { ...saved, ...rest, amount });
          expect(edit.changes?.receivedAmount, JSON.stringify({ amount, rest })).toBeUndefined();
        }
      }
    }
    expect(measurePeriodEdit(period, { ...saved, amount: "", on: "", note: "" }).problem).toMatch(/mark it as not reported/);
  });

  it("refuses an amount below zero", () => {
    expect(measurePeriodEdit(period, { ...saved, amount: "-1" }).problem).toBe("The amount received cannot be less than zero.");
  });

  it("saves a forecast on a period that has a saved source and no amount yet", async () => {
    const awaiting: Row[] = [ROWS[0], { ...ROWS[1], receipt_source_note: "Awaiting the state remittance" }];
    const noAmount = panelProps(awaiting).periods[1];
    const opened = { amount: "", on: "", note: "Awaiting the state remittance", forecast: "", forecastNote: "" };

    expect(measurePeriodEdit(noAmount, { ...opened, forecast: "60000" })).toEqual({
      changes: { forecastAmount: "60000" },
      problem: null,
    });
    // Removing the stray source needs no amount either.
    expect(measurePeriodEdit(noAmount, { ...opened, note: "" })).toEqual({
      changes: { receiptSourceNote: null },
      problem: null,
    });
    // New source wording, or a date, still needs the amount it describes.
    expect(measurePeriodEdit(noAmount, { ...opened, note: "State remittance advice" }).problem).toBe("Enter the amount received.");
    expect(measurePeriodEdit(noAmount, { ...opened, on: "2026-01-20" }).problem).toBe("Enter the amount received.");

    const { send } = renderPanel(awaiting);
    const form = openEdit("FY26 Q2");
    fireEvent.change(form.getByLabelText("Adopted forecast"), { target: { value: "60000" } });
    expect(form.queryByRole("status")).toBeNull();
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).body).toEqual({ periodId: UNREPORTED, forecastAmount: "60000" });
  });

  it("clears the forecast when its box is emptied, since no forecast is a real state", () => {
    const withForecast = { ...period, forecastAmount: 60000 };
    expect(measurePeriodEdit(withForecast, { ...saved, forecast: "" }).changes).toEqual({ forecastAmount: null });
  });
});

/**
 * A receipt dated 2031 once saved and counted in the fund total. 01:00 UTC on
 * October 13 is still October 12 in Los Angeles and already October 13 in
 * Tokyo, so each case would fail if the panel used the server's or the
 * browser's day.
 */
describe("a receipt cannot be dated after the workspace's day", () => {
  const LOS_ANGELES: WorkspaceCalendar = { timeZone: "America/Los_Angeles", source: "workspace_setting" };
  const TOKYO: WorkspaceCalendar = { timeZone: "Asia/Tokyo", source: "workspace_setting" };
  const period = panelProps(ROWS).periods[0];
  const saved = { amount: "50000", on: "2025-10-20", note: "Treasurer's remittance advice", forecast: "", forecastNote: "" };
  const atOneUtc = () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T01:00:00Z"));
  };

  it("refuses a later day and accepts the day itself", () => {
    expect(measurePeriodEdit(period, { ...saved, on: "2026-10-13" }, "2026-10-12")).toEqual({
      changes: null,
      problem: "The date received is in the future.",
    });
    expect(measurePeriodEdit(period, { ...saved, on: "2026-10-12" }, "2026-10-12")).toEqual({
      changes: { receivedOn: "2026-10-12" },
      problem: null,
    });
  });

  it("leaves a later date saved earlier alone, so the rest of the period can be edited", () => {
    const future = { ...period, receivedOn: "2031-12-31" };
    const opened = { ...saved, on: "2031-12-31" };
    expect(measurePeriodEdit(future, { ...opened, amount: "98765.43" }, "2026-10-12")).toEqual({
      changes: { receivedAmount: "98765.43" },
      problem: null,
    });
    expect(measurePeriodEdit(future, { ...opened, on: "2032-01-01" }, "2026-10-12").problem).toBe(
      "The date received is in the future."
    );
    expect(measurePeriodEdit(future, { ...opened, on: "2026-10-01" }, "2026-10-12").changes).toEqual({ receivedOn: "2026-10-01" });
  });

  it("limits the date field to the workspace's day and will not send a later one", () => {
    atOneUtc();
    const { send } = renderPanel(ROWS, true, LOS_ANGELES);
    const form = openEdit("FY26 Q1");
    const date = form.getByLabelText("Date received");
    expect(date).toHaveAttribute("max", "2026-10-12");
    expect(form.getByText("Today or earlier (America/Los_Angeles).")).toBeInTheDocument();

    fireEvent.change(date, { target: { value: "2026-10-13" } });
    expect(form.getByRole("status")).toHaveTextContent("The date received is in the future.");
    expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Edit FY26 Q1" }));
    expect(send).not.toHaveBeenCalled();
    expect(date).toHaveValue("2026-10-13");
  });

  it("uses the day of the workspace's own zone", async () => {
    atOneUtc();
    const { send } = renderPanel(ROWS, true, TOKYO);
    const form = openEdit("FY26 Q1");
    const date = form.getByLabelText("Date received");
    expect(date).toHaveAttribute("max", "2026-10-13");
    fireEvent.change(date, { target: { value: "2026-10-13" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).body).toEqual({ periodId: REPORTED, receivedOn: "2026-10-13" });
  });

  it("sets no limit beside a later saved date, and leaves the check to the server with no calendar", () => {
    atOneUtc();
    const later = ROWS.map((row) => (row.id === REPORTED ? { ...row, received_on: "2031-12-31" } : row));
    const first = renderPanel(later, true, LOS_ANGELES);
    expect(openEdit("FY26 Q1").getByLabelText("Date received")).not.toHaveAttribute("max");
    first.view.unmount();

    renderPanel(ROWS, true, null);
    const form = openEdit("FY26 Q1");
    expect(form.getByLabelText("Date received")).not.toHaveAttribute("max");
    fireEvent.change(form.getByLabelText("Date received"), { target: { value: "2031-12-31" } });
    expect(form.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});

describe("the allocation column says little, and says it once", () => {
  const THREE: Row[] = [1, 2, 3].map((quarter) => ({
    ...ROWS[0],
    id: `3333333${quarter}-3333-4333-8333-333333333333`,
    period_label: `FY27 Q${quarter}`,
    period_start: `2026-${String(quarter * 3 - 2).padStart(2, "0")}-01`,
    period_end: `2026-${String(quarter * 3).padStart(2, "0")}-${quarter === 1 ? 31 : 30}`,
  }));
  const needsEdition = { available: true as const, vintageDependentCategoryLabels: ["Street repair", "Bus service"] };

  function show(rows: Row[], allocation: Parameters<typeof panelProps>[1]) {
    return render(<MeasureFundPanel measureId="m" currencyCode="USD" canWrite {...panelProps(rows, allocation)} />);
  }

  it("counts allocations in words", () => {
    const one = show([ROWS[0]], { allocationRowCount: 1 });
    expect(screen.getByText("1 allocation")).toBeInTheDocument();
    one.unmount();
    show([ROWS[0]], { allocationRowCount: 3 });
    expect(screen.getByText("3 allocations")).toBeInTheDocument();
  });

  it("says what a saved allocation could not distribute, to viewers too", () => {
    render(<MeasureFundPanel measureId="m" currencyCode="USD" canWrite={false} {...panelProps([ROWS[0]], { allocationRowCount: 3,
      undistributed: [{ periodId: REPORTED, categoryId: "roads", categoryLabel: "Local roads", amount: 1094822.52,
        reason: "Missing Population figure in every edition: Birch." }] })} />);
    expect(screen.getByRole("row", { name: /FY26 Q1/ })).toHaveTextContent(
      "Not distributed: Local roads, $1,094,822.52. Missing Population figure in every edition: Birch.");
  });

  it("says what was not distributed beside the result of applying the ordinance", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ undistributed: [
      { periodId: REPORTED, categoryId: "roads", categoryLabel: "Local roads", amount: 1094822.52,
        reason: "Missing Population figure (1999): every recipient." }] }), { status: 201 })));
    show([ROWS[0]], {});
    fireEvent.click(screen.getByRole("button", { name: "Apply the ordinance" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Not distributed: Local roads, $1,094,822.52. Missing Population figure (1999): every recipient.");
  });

  it("says a recompute's outcome in the period's own row, in place of what the saved period can tell", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ undistributed: [
      { periodId: THREE[1].id, categoryId: "roads", categoryLabel: "Local roads", amount: 50000,
        reason: "Missing Population figure (1999): every recipient." }] }), { status: 201 })));
    show(THREE, { allocationRowCount: 3, allocation: needsEdition,
      undistributed: [{ periodId: THREE[1].id, categoryId: "roads", categoryLabel: "Local roads", amount: 50000,
        reason: "Missing Population figure in every edition: Birch." }] });
    const box = screen.getByLabelText("Edition for FY27 Q2");
    const row = box.closest("tr") as HTMLElement;
    fireEvent.change(box, { target: { value: "1999" } });
    fireEvent.click(within(row).getByRole("button", { name: "Recompute" }));

    expect(await within(row).findByRole("status")).toHaveTextContent("Missing Population figure (1999): every recipient.");
    expect(row).not.toHaveTextContent("Birch");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    // The other periods keep what their saved allocations say.
    expect(screen.getAllByText(/in every edition: Birch/)).toHaveLength(2);
  });

  it("says a refused recompute beside the period, and keeps what was saved", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "The rule changed." }), { status: 409 })));
    show([THREE[0]], { allocationRowCount: 3, undistributed: [{ periodId: THREE[0].id, categoryId: "roads", categoryLabel: "Local roads", amount: 50000, reason: null }] });
    const row = screen.getByRole("row", { name: /FY27 Q1/ });
    fireEvent.click(within(row).getByRole("button", { name: "Recompute" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent("The rule changed.");
    expect(row).toHaveTextContent("Not distributed: Local roads");
  });

  it("asks for the edition once, however many periods wait on it", () => {
    show(THREE, { allocationRowCount: 3, allocation: needsEdition });

    const prompts = screen.getAllByText(/edition of the figures/);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toHaveTextContent("allocated nothing from Street repair, Bus service.");
    for (const quarter of [1, 2, 3]) {
      const box = screen.getByLabelText(`Edition for FY27 Q${quarter}`);
      expect(box).toHaveAttribute("aria-describedby", prompts[0].id);
      expect(within(box.closest("tr") as HTMLElement).getByRole("button", { name: "Recompute" })).toBeDisabled();
    }
    expect(document.body.textContent).not.toMatch(/vintage/i);
  });

  it("keeps the edition note in place while the boxes fill", () => {
    show([THREE[0]], { allocation: needsEdition });
    const box = screen.getByLabelText("Edition for FY27 Q1");
    fireEvent.change(box, { target: { value: "2" } });
    const note = document.getElementById(box.getAttribute("aria-describedby")!);
    expect(note).toHaveTextContent("written as it is under Apportionment values");
    expect(note).toHaveTextContent("allocated nothing from Street repair, Bus service.");
  });

  it("shows no edition note when no period has a box for one", () => {
    const pooled = show(THREE, {});
    expect(screen.queryByText(/edition of the figures/)).toBeNull();
    pooled.unmount();
    show([{ ...THREE[0], received_amount: null, received_on: null }], { allocation: needsEdition });
    expect(screen.queryByLabelText("Edition for FY27 Q1")).toBeNull();
    expect(screen.queryByText(/edition of the figures/)).toBeNull();
  });

  it("counts one stretch of missing calendar as one", () => {
    show([ROWS[0], { ...ROWS[0], id: UNREPORTED, period_label: "FY26 Q3", period_start: "2026-01-01", period_end: "2026-03-31" }], {});
    expect(screen.getByText(/This is a floor/)).toHaveTextContent("; 1 stretch of the calendar is covered by no period at all.");
  });

  it("writes no count as a word with (s) on the measure screens", () => {
    const folder = path.join(process.cwd(), "src/components/measures");
    const files = [
      ...readdirSync(folder).map((name) => path.join(folder, name)),
      path.join(process.cwd(), "src/app/(app)/programs/[programId]/measure/page.tsx"),
    ];
    const found = files.filter((file) => /[a-z]\((?:s|es)\)/.test(readFileSync(file, "utf8")));
    expect(found).toEqual([]);
  });

  it("answers a duplicate figure in the same word as the box it was typed in", () => {
    const route = readFileSync(path.join(process.cwd(), "src/app/api/measures/[measureId]/basis-values/route.ts"), "utf8");
    expect(route).toMatch(/"[^"\n]*\bedition\b[^"\n]*"/);
    expect(route).not.toMatch(/"[^"\n]*\bvintage\b[^"\n]*"/i);
  });
});

describe("the receipts total before anything is reported", () => {
  const heading = () => screen.getByRole("heading", { name: "Fund receipts" }).parentElement!;

  it("says so instead of a zero, and keeps a reported zero", () => {
    const { refreshWith } = renderPanel([ROWS[1]]);
    expect(heading()).toHaveTextContent(/Not reported yet\s*No receipt has been reported for FY26 Q2\./);
    expect(heading()).not.toHaveTextContent(/0\.00|or more|floor/);
    refreshWith([{ ...ROWS[1], received_amount: "0.00" }]);
    expect(heading()).toHaveTextContent("0.00");
    expect(heading()).not.toHaveTextContent("Not reported yet");
  });
});

describe("the receipts table fits a phone", () => {
  it("stacks each period under its column names instead of forcing a wide table", () => {
    renderPanel();
    const table = within(screen.getByRole("region", { name: "Fund receipts" })).getByRole("table");
    expect(table.className).not.toMatch(/min-w-/);
    expect(table).toHaveClass("block", "@4xl:table");
    expect(table.querySelector("thead")).toHaveClass("hidden", "@4xl:table-header-group");

    const row = within(table).getByRole("rowheader", { name: /FY26 Q1/ }).closest("tr") as HTMLElement;
    expect(row).toHaveClass("grid", "@4xl:table-row");
    for (const name of ["Fiscal year", "Adopted forecast", "Received", "Allocation"]) {
      expect(within(row).getByText(name)).toHaveClass("@4xl:hidden");
    }
    expect(within(row).getByRole("button", { name: "Edit FY26 Q1" }).closest("td")).toHaveClass("block", "@4xl:table-cell");
  });
});

describe("the measure page hands the panel the saved words", () => {
  it("passes the receipt date, its source and the forecast source", () => {
    const page = readFileSync(
      path.join(process.cwd(), "src/app/(app)/programs/[programId]/measure/page.tsx"),
      "utf8"
    );
    expect(page).toContain("receivedOn: line.receivedOn");
    expect(page).toContain("receiptSourceNote: row?.receipt_source_note");
    expect(page).toContain("forecastBasisNote: row?.forecast_basis_note");
  });

  it("passes the workspace calendar to both date fields", () => {
    const page = readFileSync(
      path.join(process.cwd(), "src/app/(app)/programs/[programId]/measure/page.tsx"),
      "utf8"
    );
    expect(page.match(/workspaceCalendar=\{workspaceCalendar\}/g)).toHaveLength(2);
    expect(page).toContain("loadWorkspaceCalendar(supabase, program.workspace_id)");
  });
});
