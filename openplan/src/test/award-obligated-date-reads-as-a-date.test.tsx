import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { AwardObligatedOnControl } from "@/components/projects/award-obligated-on-control";

it("writes the obligated date in words and keeps the stored day in the date box", () => {
  render(<AwardObligatedOnControl awardId="award-1" updatedAt="2026-12-12T00:00:00Z" obligatedOn="2026-12-11" canWrite timeZone="America/Los_Angeles" />);
  expect(screen.getByText("Dec 11, 2026")).toBeVisible();
  expect(screen.getByLabelText("Date the award was obligated, authorized or allocated")).toHaveValue("2026-12-11");
});
