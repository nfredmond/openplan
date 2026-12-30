import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ProjectBudgetEditor } from "@/components/projects/project-budget-editor";
import { mayHaveUnsavedWork } from "@/lib/ui/unsaved-work";

const fetchMock = vi.fn();
const amount = () => screen.getByLabelText("Budget amount") as HTMLInputElement;
const sent = () => JSON.parse(fetchMock.mock.calls.at(-1)![1].body as string);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("project budget editor", () => {
  it("shows a viewer nothing", () => {
    const { container } = render(<ProjectBudgetEditor projectId="p1" currentBudget={500000} canWrite={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks only for the amount the first time", async () => {
    render(<ProjectBudgetEditor projectId="p1" currentBudget={null} canWrite />);
    expect(screen.queryByLabelText("Reason for the change")).toBeNull();
    expect(screen.queryByLabelText("Date approved")).toBeNull();
    expect(screen.queryByText(/approval/)).toBeNull();
    expect(mayHaveUnsavedWork()).toBe(false);
    fireEvent.change(amount(), { target: { value: "$500,000" } });
    expect(mayHaveUnsavedWork()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Project budget saved.");
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
    expect(sent()).toEqual({ budgetAmount: 500000, budgetReplaces: null });
    expect(refresh).toHaveBeenCalled();
  });

  it("asks for the reason and approval date when a budget exists", async () => {
    render(<ProjectBudgetEditor projectId="p1" currentBudget={500000} canWrite />);
    fireEvent.change(amount(), { target: { value: "560000.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Change budget" }));
    expect(screen.getByRole("alert")).toHaveTextContent("reason");
    expect(screen.getByLabelText("Date approved")).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Added a signal" } });
    fireEvent.change(screen.getByLabelText("Date approved"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Change budget" }));
    await screen.findByRole("status");
    expect(sent()).toEqual({ budgetAmount: 560000.5, budgetReplaces: "500000", budgetChangeReason: "Added a signal", budgetApprovedOn: "2026-12-01" });
  });

  it("records the reason and day after a clear without offering to clear again", async () => {
    render(<ProjectBudgetEditor projectId="p1" currentBudget={null} previouslyCleared canWrite />);
    expect(screen.queryByText("Clear budget")).toBeNull();
    fireEvent.change(amount(), { target: { value: "560000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Reinstated" } });
    fireEvent.change(screen.getByLabelText("Date approved"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    expect(await screen.findByRole("status")).toHaveTextContent("recorded in project decisions");
    expect(sent()).toEqual({ budgetAmount: 560000, budgetReplaces: null, budgetChangeReason: "Reinstated", budgetApprovedOn: "2026-12-01" });
  });

  it("keeps everything typed when a save fails", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "Try again later." }), { status: 500 }));
    render(<ProjectBudgetEditor projectId="p1" currentBudget={500000} canWrite />);
    fireEvent.change(amount(), { target: { value: "560000" } });
    fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Added a signal" } });
    fireEvent.change(screen.getByLabelText("Date approved"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Change budget" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again later.");
    expect(amount().value).toBe("560000");
    expect(screen.getByLabelText("Reason for the change")).toHaveValue("Added a signal");
    expect(screen.getByLabelText("Date approved")).toHaveValue("2026-12-01");
  });

  it("shows the budget it says it replaces, also after the page reloads", async () => {
    const { rerender } = render(<ProjectBudgetEditor projectId="p1" currentBudget={500000} canWrite />);
    expect(screen.getByText(/Current budget \$500,000\.00\./)).toBeInTheDocument();
    rerender(<ProjectBudgetEditor projectId="p1" currentBudget={700000.25} canWrite />);
    expect(screen.getByText(/Current budget \$700,000\.25\./)).toBeInTheDocument();
    fireEvent.change(amount(), { target: { value: "560000" } });
    fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Added a signal" } });
    fireEvent.change(screen.getByLabelText("Date approved"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Change budget" }));
    await waitFor(() => expect(sent().budgetReplaces).toBe("700000.25"));
  });

  it("says what to do when the network fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ProjectBudgetEditor projectId="p1" currentBudget={null} canWrite />);
    fireEvent.change(amount(), { target: { value: "560000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check your connection and try again.");
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(amount().value).toBe("560000");
  });

  it("clears a budget with a reason and date", async () => {
    render(<ProjectBudgetEditor projectId="p1" currentBudget={500000} canWrite />);
    fireEvent.change(screen.getByLabelText("Reason for the change"), { target: { value: "Entered on the wrong project" } });
    fireEvent.change(screen.getByLabelText("Date approved"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear budget" }));
    await waitFor(() => expect(sent().budgetAmount).toBeNull());
  });

  it.each(["", "0", "$0.00", "5,00", "1.005", "abc", "-5", "1e6"])("does not send an amount it cannot read exactly: %j", (value) => {
    render(<ProjectBudgetEditor projectId="p1" currentBudget={null} canWrite />);
    fireEvent.change(amount(), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    expect(screen.getByRole("alert")).toHaveTextContent("whole cents");
    expect(amount()).toHaveFocus();
    expect(amount()).toBeInvalid();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
