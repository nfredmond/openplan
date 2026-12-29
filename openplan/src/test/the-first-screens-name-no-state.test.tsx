import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import PublicLandingPage from "@/app/(public)/page";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { stripSourceComments } from "@/test/helpers/source-text";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

/**
 * The first screens are read by planners in every state. They used to list
 * "RTPAs", warn about a "CEQA determination" and suggest two California agency
 * names, all of which belong to one state.
 */
const ONE_STATE_ONLY = /\bRTPAs?\b|\bCEQA\b|\bDavis\b|\bYolo\b/;

describe("the first screens name no state", () => {
  it("keeps the homepage's audience and its limit on screening, in words any state uses", () => {
    const { container } = render(<PublicLandingPage />);
    expect(container).toHaveTextContent(/MPOs and regional planning agencies/);
    // The limit itself stays: screening cannot stand in for environmental review.
    expect(container).toHaveTextContent(/It cannot establish a forecast, an engineering design or an environmental review finding\./);
    expect(container.textContent ?? "").not.toMatch(ONE_STATE_ONLY);
  });

  it("suggests a workspace name that fits any agency", () => {
    render(<OnboardingWizard />);
    const field = screen.getByLabelText("Workspace or agency name");
    expect(field).toHaveAttribute("placeholder", "Regional Planning Commission");
    expect(field.getAttribute("placeholder") ?? "").not.toMatch(ONE_STATE_ONLY);
  });

  it("asks for a missing workspace name once, and stops asking when it is typed", () => {
    render(<OnboardingWizard />);
    const field = screen.getByLabelText("Workspace or agency name");
    // A limit on the field would cut a long name without a word. The server says so.
    expect(field).not.toHaveAttribute("maxlength");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name for your workspace or agency.");
    fireEvent.change(field, { target: { value: "Agency" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("describes the site to search engines without one state's agency type", () => {
    const layout = stripSourceComments(readFileSync(path.join(process.cwd(), "src/app/layout.tsx"), "utf8"));
    const description = layout.match(/description:\s*"([^"]+)"/)?.[1] ?? "";
    expect(description).toMatch(/regional agencies/);
    expect(description).not.toMatch(ONE_STATE_ONLY);
  });
});
