import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { AerialMissionStatusEditor } from "@/components/aerial/aerial-mission-status-editor";
import { MissionDetailsEditor } from "@/components/aerial/mission-details-editor";

let fetchMock: ReturnType<typeof vi.fn>;
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const sent = () => {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, method: init.method, body: JSON.parse(String(init.body)) };
};

beforeEach(() => {
  refresh.mockClear();
  fetchMock = vi.fn(async () => answer({}));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function openEditor() {
  render(<MissionDetailsEditor missionId="mission-1" details={{ title: "Coridor survey", geographyLabel: "Main Street", notes: "Fly early" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
}

describe("fixing a mission's details", () => {
  it("sends only the field that changed, then closes and refreshes", async () => {
    openEditor();
    fireEvent.change(screen.getByLabelText("Mission name"), { target: { value: " Corridor survey " } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({ url: "/api/aerial/missions/mission-1", method: "PATCH", body: { title: "Corridor survey" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit details" })).toHaveFocus());
    expect(screen.queryByLabelText("Mission name")).toBeNull();
  });

  it("gives the keyboard its place back after Cancel, and takes it only then", () => {
    const details = { title: "Corridor survey", geographyLabel: null, notes: null };
    render(<MissionDetailsEditor missionId="mission-1" details={details} />);
    expect(screen.getByRole("button", { name: "Edit details" })).not.toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Edit details" })).toHaveFocus();
  });

  it("clears a place or note that was emptied", async () => {
    openEditor();
    fireEvent.change(screen.getByLabelText(/^Place/), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent().body).toEqual({ geographyLabel: null, notes: null });
  });

  it("shows the reason a save failed and keeps the typed text", async () => {
    fetchMock.mockResolvedValue(answer({ error: "Workspace access denied" }, 403));
    openEditor();
    fireEvent.change(screen.getByLabelText("Mission name"), { target: { value: "Corridor survey" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Workspace access denied");
    expect(screen.getByLabelText("Mission name")).toHaveValue("Corridor survey");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("sends nothing for a blank name or an unchanged form", () => {
    openEditor();
    fireEvent.change(screen.getByLabelText("Mission name"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name for the mission.");
    fireEvent.change(screen.getByLabelText("Mission name"), { target: { value: "Coridor survey" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(screen.getByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("changing a mission's status", () => {
  it("goes back to the saved status and says why when the change is refused", async () => {
    fetchMock.mockResolvedValue(answer({ error: "Workspace access denied" }, 403));
    render(<AerialMissionStatusEditor missionId="mission-1" currentStatus="planned" />);
    fireEvent.change(screen.getByLabelText("Update mission status"), { target: { value: "complete" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Status not changed: Workspace access denied");
    expect(screen.getByLabelText("Update mission status")).toHaveValue("planned");
  });
});
