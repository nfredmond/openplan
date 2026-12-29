import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MoeEditor } from "@/components/measures/moe-editor";
import { buildMeasureMoeSummary } from "@/lib/measures/claims";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

/**
 * The two figures arrive months apart and the boxes always start blank. The
 * form used to send both as typed, so recording the reported figure sent ""
 * for the required one, which the route writes as a withdrawal: the saved
 * required figure was erased under "Maintenance-of-effort figures recorded."
 * An entry the number box could not read was erased the same way.
 */
const RECIPIENT = "11111111-1111-4111-8111-111111111111";

function renderEditor() {
  const send = vi.fn(async () => new Response(JSON.stringify({ moeRecord: {} }), { status: 201 }));
  vi.stubGlobal("fetch", send);
  render(
    <MoeEditor
      measureId="m"
      summary={buildMeasureMoeSummary({ records: [] })}
      recipients={[{ id: RECIPIENT, name: "City of Osgood" }]}
      fiscalYearLabels={["FY26"]}
      currencyCode="USD"
      canWrite
    />
  );
  fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: RECIPIENT } });
  fireEvent.change(screen.getByLabelText("Fiscal year"), { target: { value: "FY26" } });
  fireEvent.change(screen.getByLabelText("Where these come from"), { target: { value: "Audited accounts" } });
  return send;
}

function sentBody(send: ReturnType<typeof vi.fn>) {
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/measures/m/moe");
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("stacks each record on a phone, with every amount beside its column's name", () => {
  render(
    <MoeEditor
      measureId="m"
      summary={buildMeasureMoeSummary({ records: [{ id: "r1", recipient_id: RECIPIENT, fiscal_year_label: "FY26", required_amount: 1200, reported_amount: 1000 }] })}
      recipients={[{ id: RECIPIENT, name: "City of Osgood" }]}
      fiscalYearLabels={["FY26"]}
      currencyCode="USD"
      canWrite={false}
    />
  );
  expect(screen.getByRole("table").className).not.toMatch(/min-w-/);
  const cells = [...screen.getByRole("rowheader", { name: "City of Osgood" }).closest("tr")!.querySelectorAll("td")];
  expect(cells.map((cell) => cell.querySelector("span")!.textContent)).toEqual(["Fiscal year", "Required", "Reported", "Difference", "Status"]);
  expect(cells[1].textContent).toMatch(/1,200\.00/);
});

describe("recording one maintenance-of-effort figure leaves the other alone", () => {
  it("sends no required amount when only the reported figure is typed", async () => {
    const send = renderEditor();
    fireEvent.change(screen.getByLabelText("Reported"), { target: { value: "1310500" } });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    const body = sentBody(send);
    expect(body.reportedAmount).toBe(1310500);
    expect(Object.prototype.hasOwnProperty.call(body, "requiredAmount")).toBe(false);
  });

  it("sends no reported amount when only the required figure is typed", async () => {
    const send = renderEditor();
    fireEvent.change(screen.getByLabelText("Required"), { target: { value: "$1,250,000.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    const body = sentBody(send);
    expect(body.requiredAmount).toBe(1250000.5);
    expect(Object.prototype.hasOwnProperty.call(body, "reportedAmount")).toBe(false);
  });

  it("still records a typed zero, which is a figure somebody reported", async () => {
    const send = renderEditor();
    fireEvent.change(screen.getByLabelText("Reported"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(sentBody(send).reportedAmount).toBe(0);
  });

  it("has nothing to record while both boxes are blank", () => {
    renderEditor();
    expect(screen.getByRole("button", { name: "Record" })).toBeDisabled();
  });
});

describe("a wrong maintenance-of-effort entry is refused, not sent as blank", () => {
  it.each([
    ["1,25,000", "Give the required amount in dollars and cents, such as $1,250.50."],
    ["1.2.3", "Give the required amount in dollars and cents, such as $1,250.50."],
    ["-5000", "The required amount cannot be less than zero."],
  ])("refuses %s, keeps it in the box and sends nothing", (typed, message) => {
    const send = renderEditor();
    const required = screen.getByLabelText("Required");
    fireEvent.change(required, { target: { value: typed } });
    fireEvent.change(screen.getByLabelText("Reported"), { target: { value: "1310500" } });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(send).not.toHaveBeenCalled();
    expect(required).toHaveValue(typed);
    expect(required).toHaveAttribute("aria-invalid", "true");
    expect(required).toHaveFocus();
  });

  it("names the reported box when that is the wrong one", () => {
    const send = renderEditor();
    fireEvent.change(screen.getByLabelText("Required"), { target: { value: "1250000" } });
    fireEvent.change(screen.getByLabelText("Reported"), { target: { value: "$$1310500" } });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Give the reported amount in dollars and cents");
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Reported")).toHaveFocus();
  });
});
