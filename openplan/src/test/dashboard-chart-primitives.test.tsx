import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ChartBlockedNote, ChartMeterRows } from "@/components/ui/chart-primitives";
import { series, type InsightPoint } from "@/lib/dashboard/insights";

// Check the rendered warning and fill here. Contrast and layout need a browser.
const point = (label: string, drawn: number, authorised: number): InsightPoint => ({
  label,
  value: drawn,
  reference: authorised,
  formattedValue: `$${drawn}`,
  detail: `$${drawn} drawn against $${authorised} authorised`,
});

describe("money drawn beyond the award", () => {
  it.each([
    [0, "0%", false, "0%"],
    [40, "40%", false, "40%"],
    [99.99, "100%", false, "100%"],
    [100, "100%", false, "100%"],
    [100.01, "Over 100%", true, "100%"],
    [100.49, "Over 100%", true, "100%"],
    [120, "120%", true, "100%"],
  ] as const)("renders $%s against a 100 dollar award without rounding away warnings", (amount, label, over, width) => {
    render(<ChartMeterRows series={series([point("CMAQ", amount, 100)])} />);
    const row = screen.getByRole("listitem");
    expect(row).toHaveAttribute("data-over-award", String(over));
    expect(screen.getByText(label).parentElement).toHaveTextContent(`${label} drawn`);
    expect(row.textContent?.includes("Over the award")).toBe(over);
    expect(row.querySelectorAll("svg")).toHaveLength(over ? 1 : 0);
    expect(row.querySelector<HTMLElement>("[role=img] > div")?.style.width).toBe(width);
  });

  it("warns only on the row that exceeds its own award", () => {
    render(<ChartMeterRows series={series([point("STBG", 40, 120), point("CMAQ", 90, 80)])} />);
    const [within, over] = screen.getAllByRole("listitem");
    expect(within).not.toHaveTextContent("Over the award");
    expect(over).toHaveTextContent("Over the award");
    expect(within.querySelector("svg")).toBeNull();
    expect(over.querySelector("svg")).not.toBeNull();
  });

  it("announces an overclaim even without a separate detail sentence", () => {
    render(<ChartMeterRows series={series([{ label: "STBG", value: 100.01, reference: 100 }])} />);
    expect(screen.getByRole("img")).toHaveAccessibleName("STBG: Over 100% drawn");
  });
});

describe("the sentence shown instead of a figure", () => {
  it("gives a failed read its own lead, not the empty one", () => {
    const { unmount } = render(<ChartBlockedNote reason="The runs could not be read." kind="unreadable" />);
    const note = screen.getByTestId("chart-blocked");
    expect(note).toHaveAttribute("data-blocked-kind", "unreadable");
    expect(note).toHaveTextContent("Could not be read");
    expect(note).not.toHaveTextContent("Nothing here yet");
    unmount();

    render(<ChartBlockedNote reason="Nothing has run yet." kind="empty" />);
    expect(screen.getByTestId("chart-blocked")).toHaveTextContent("Nothing here yet");
  });
});
