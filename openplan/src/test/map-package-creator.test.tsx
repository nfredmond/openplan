import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MapPackageCreator } from "@/components/map-packages/map-package-creator";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

describe("map package form", () => {
  it("says a missing client name once, under the client name", () => {
    render(
      <MapPackageCreator
        workspaceId="workspace-1"
        workspaceName=""
        projects={[{ id: "project-1", name: "Main Street" }]}
        opportunities={[]}
        connections={[{ id: "computer-1", projectId: "project-1", label: "Office computer", status: "ready" }]}
        initialProjectId={null}
        initialOpportunityId={null}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Make maps" }));
    const next = () => fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    next();
    next();
    next();
    fireEvent.change(screen.getByLabelText("Computer"), { target: { value: "computer-1" } });
    next();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    const sentence = "Say whose name goes on the maps.";
    expect(screen.getAllByText(sentence)).toHaveLength(1);
    expect(screen.getByLabelText("Client name on maps")).toHaveAccessibleDescription(sentence);
  });
});
