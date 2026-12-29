import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BasisValueEditor, type MeasureBasisValueRow } from "@/components/measures/basis-value-editor";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

const recipients = [
  { id: "city", name: "Synthetic City", isActive: true },
  { id: "district", name: "Synthetic District", isActive: true },
  { id: "retired", name: "Inactive Agency", isActive: false },
];
const laneMiles = { id: "lane_miles", label: "Lane miles", statedSourceNote: "Certified road report", vintageInForce: "2025 roads" };
const population = { id: "population", label: "Population", statedSourceNote: "Certified population estimate", vintageInForce: "2026 population" };
const periods = [
  { id: "q1", periodLabel: "Quarter 1", fiscalYearLabel: "FY26", basisDefinitions: [laneMiles] },
  { id: "q2", periodLabel: "Quarter 2", fiscalYearLabel: "FY26", basisDefinitions: [population] },
];
const values: MeasureBasisValueRow[] = [
  { id: "roads", recipientId: "city", basisId: "lane_miles", vintageLabel: "2025 roads", basisValue: 0,
    basisSourceNote: "Certified zero road inventory", statedOn: "2026-01-10" },
  { id: "population", recipientId: "district", basisId: "population", vintageLabel: "2026 population", basisValue: 300,
    basisSourceNote: "Certified population source", statedOn: "2026-01-10" },
  { id: "old", recipientId: "city", basisId: "population", vintageLabel: "2025 population", basisValue: 100,
    basisSourceNote: "Previous population source", statedOn: "2025-01-10" },
];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
});

function show(overrides: Partial<React.ComponentProps<typeof BasisValueEditor>> = {}) {
  return render(<BasisValueEditor measureId="fund" recipients={recipients} periods={periods}
    basisValues={values} canWrite {...overrides} />);
}

function choosePeriod(id: string) {
  fireEvent.change(screen.getByLabelText("Figures for period"), { target: { value: id } });
}

function enterFigure(basis = "population", figure = "17") {
  for (const [label, value] of [
    ["Recipient", "city"], ["Basis", basis], ["Edition", "Stated edition"],
    ["Figure", figure], ["Where it came from", "Checked source"],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function figureRow(source: string) {
  return within(screen.getByText(source).closest("tr")!);
}

describe("historical apportionment figure entry", () => {
  it("clears every draft field on a period change, even when the basis id stays the same", () => {
    show({ periods: [
      periods[0],
      { ...periods[1], basisDefinitions: [{ ...laneMiles, vintageInForce: "2026 roads" }] },
    ] });
    const selector = screen.getByLabelText("Figures for period");
    selector.focus();
    enterFigure("lane_miles");
    expect(screen.getByRole("button", { name: "Record the figure" })).toBeEnabled();
    choosePeriod("q1");
    expect(selector).toHaveFocus();
    for (const label of ["Recipient", "Basis", "Edition", "Where it came from"]) {
      expect(screen.getByLabelText(label)).toHaveValue("");
    }
    expect(screen.getByLabelText("Figure")).toHaveValue(null);
    expect(screen.getByRole("button", { name: "Record the figure" })).toBeDisabled();
    choosePeriod("q2");
    expect(screen.getByLabelText("Edition")).toHaveValue("");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears figure, vintage and source when choosing a different basis within a period", () => {
    show({ periods: [{ ...periods[1], basisDefinitions: [population, laneMiles] }] });
    enterFigure();
    fireEvent.change(screen.getByLabelText("Basis"), { target: { value: "lane_miles" } });
    expect(screen.getByLabelText("Recipient")).toHaveValue("city");
    expect(screen.getByLabelText("Edition")).toHaveValue("");
    expect(screen.getByLabelText("Figure")).toHaveValue(null);
    expect(screen.getByLabelText("Where it came from")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Record the figure" })).toBeDisabled();
  });

  it("records an explicit zero for the earlier basis without inventing a period association", async () => {
    show();
    choosePeriod("q1");
    enterFigure("lane_miles", "");
    const save = screen.getByRole("button", { name: "Record the figure" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Figure"), { target: { value: "0" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await screen.findByText("Figure recorded.");
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, request] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/measures/fund/basis-values");
    expect(request?.method).toBe("POST");
    expect(JSON.parse(request?.body as string)).toEqual({
      recipientId: "city", basisId: "lane_miles", vintageLabel: "Stated edition", basisValue: "0",
      basisSourceNote: "Checked source", statedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Figure")).toHaveValue(null);
    expect(screen.getByLabelText("Where it came from")).toHaveValue("");
  });

  it("checks missing figures and In force badges against only the selected rule, regardless of row order", () => {
    show({ basisValues: [...values].reverse() });
    expect(figureRow("Certified population source").getByText("In force")).toBeInTheDocument();
    expect(figureRow("Certified zero road inventory").queryByText("In force")).toBeNull();
    choosePeriod("q1");
    expect(figureRow("Certified zero road inventory").getByText("In force")).toBeInTheDocument();
    expect(figureRow("Certified zero road inventory").getByText("0")).toBeInTheDocument();
    expect(figureRow("Certified population source").queryByText("In force")).toBeNull();
    expect(figureRow("Previous population source").queryByText("In force")).toBeNull();
    const gap = screen.getByText(/has no figure for edition/);
    expect(gap).toHaveTextContent("2025 roads for Synthetic District");
    expect(gap).not.toHaveTextContent("Synthetic City");
    expect(gap).not.toHaveTextContent("Inactive Agency");
    expect(within(screen.getByLabelText("Recipient")).queryByRole("option", { name: "Inactive Agency" })).toBeNull();
  });

  it("does not infer a missing ordinance vintage from any stored row", () => {
    show({ periods: [{ ...periods[0], basisDefinitions: [{ ...laneMiles, vintageInForce: null }] }] });
    expect(screen.getByText(/Which edition governs/)).toHaveTextContent("not recorded");
    expect(screen.queryByText("In force")).toBeNull();
    expect(screen.queryByText(/has no figure for edition/)).toBeNull();
    expect(screen.getByLabelText("Edition")).toHaveValue("");
  });

  it("preserves manual basis entry when no definitions are recorded", () => {
    show({ periods: [{ id: "manual", periodLabel: "Manual period", fiscalYearLabel: "FY26", basisDefinitions: [] }] });
    expect(screen.getByLabelText("Basis").tagName).toBe("INPUT");
    expect(screen.queryByText("In force")).toBeNull();
    expect(screen.queryByText(/has no figure for edition/)).toBeNull();
    enterFigure("documented_basis");
    expect(screen.getByRole("button", { name: "Record the figure" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Basis"), { target: { value: "corrected_basis" } });
    expect(screen.getByLabelText("Figure")).toHaveValue(null);
    expect(screen.getByLabelText("Edition")).toHaveValue("");
    expect(screen.getByLabelText("Where it came from")).toHaveValue("");
  });

  it("withholds edits for a damaged rule and restores valid choices when switching back", () => {
    show({ periods: [periods[0], { ...periods[1], basisDefinitions: [], unavailableMessage: "Rule read failed." }] });
    expect(screen.getByRole("status")).toHaveTextContent("Rule read failed.");
    expect(screen.queryByRole("button", { name: "Record the figure" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByText("In force")).toBeNull();
    choosePeriod("q1");
    expect(screen.getByLabelText("Basis").tagName).toBe("SELECT");
    expect(screen.getByRole("button", { name: "Record the figure" })).toBeDisabled();
  });

  it("stacks each figure on a phone, with every value beside its column's name", () => {
    show();
    const table = screen.getByRole("table");
    expect(table.className).not.toMatch(/min-w-/);
    const row = within(table).getByRole("rowheader", { name: "Synthetic District" }).closest("tr")!;
    expect([...row.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual([
      "Basispopulation", "Edition2026 populationIn force", "Figure300", "Stated sourceCertified population source", "Remove",
    ]);
  });

  it("allows viewers to inspect history without add or remove controls", () => {
    show({ canWrite: false });
    choosePeriod("q1");
    expect(figureRow("Certified zero road inventory").getByText("In force")).toBeInTheDocument();
    expect(screen.queryByLabelText("Figure")).toBeNull();
    expect(screen.queryByRole("button", { name: "Record the figure" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("retains refused entries for correction and clears stale feedback when changing period", async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false,
      json: async () => ({ error: "Figure already recorded.", details: "Check the stated edition." }),
    } as Response);
    show();
    enterFigure();
    fireEvent.click(screen.getByRole("button", { name: "Record the figure" }));
    await screen.findByText("Figure already recorded.");
    expect(screen.getByText("Check the stated edition.")).toBeInTheDocument();
    expect(screen.getByLabelText("Figure")).toHaveValue(17);
    expect(mocks.refresh).not.toHaveBeenCalled();
    choosePeriod("q1");
    expect(screen.queryByText("Figure already recorded.")).toBeNull();
    expect(screen.getByLabelText("Figure")).toHaveValue(null);
  });

  it("keeps corrections as explicit removals of the recorded row", async () => {
    show();
    choosePeriod("q1");
    fireEvent.click(figureRow("Certified zero road inventory").getByRole("button", { name: "Remove" }));
    await screen.findByText("Figure removed.");
    expect(fetch).toHaveBeenCalledWith("/api/measures/fund/basis-values", expect.objectContaining({
      method: "DELETE", body: JSON.stringify({ basisValueId: "roads" }),
    }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  });
});
