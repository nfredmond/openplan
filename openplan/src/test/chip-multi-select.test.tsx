import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ChipMultiSelect } from "@/components/ui/chip-multi-select";

// jsdom has no layout, so this pins the element that caps the height to the one that scrolls.
// Capped on one and scrolled on another, the list spilled over the fields and the Save button below it.
it("scrolls the list inside the box that limits its height", () => {
  const options = Array.from({ length: 12 }, (_, index) => ({ id: String(index), label: `Report ${index}` }));
  render(<ChipMultiSelect id="links" options={options} selectedIds={[]} onChange={vi.fn()} />);

  const box = screen.getByRole("button", { name: "Report 0" }).closest("[class*='max-h-']");
  expect(box).toHaveClass("overflow-y-auto");
  expect(box).toContainElement(screen.getByRole("button", { name: "Report 11" }));
});
