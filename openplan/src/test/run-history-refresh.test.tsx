import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RunHistory } from "@/components/runs/RunHistory";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("RunHistory refresh", () => {
  it("re-reads stored runs when a just-saved run becomes current", async () => {
    const newRun = {
      id: "run-new",
      title: "Freshly saved corridor run",
      query_text: "Current conditions",
      created_at: "2026-08-25T20:00:00.000Z",
      metrics: { overallScore: 42 },
      result_geojson: { type: "FeatureCollection", features: [] },
      summary_text: "Saved result",
      ai_interpretation: null,
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ runs: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ runs: [newRun] }) });
    vi.stubGlobal("fetch", fetchMock);

    const view = render(<RunHistory canDelete workspaceId="workspace-1" />);
    await screen.findByText("No analysis runs yet");

    view.rerender(<RunHistory canDelete workspaceId="workspace-1" currentRunId="run-new" />);
    await screen.findByText("Freshly saved corridor run");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});

describe("RunHistory with more runs than one page", () => {
  const TOTAL = 60;
  const stored = Array.from({ length: TOTAL }, (_, index) => ({
    id: `run-${index}`,
    title: `Corridor ${index}`,
    query_text: "Current conditions",
    created_at: "2026-08-25T20:00:00.000Z",
    metrics: { overallScore: index },
  }));

  function stubRoute(overrides: { one?: () => unknown } = {}) {
    const fetchMock = vi.fn(async (url: string) => {
      const params = new URL(url, "http://localhost").searchParams;
      const id = params.get("id");
      if (id) {
        return (
          overrides.one?.() ?? {
            ok: true,
            status: 200,
            json: async () => ({ run: { ...stored.find((run) => run.id === id), summary_text: "Full" } }),
          }
        );
      }
      expect(params.get("view")).toBe("list");
      const offset = Number(params.get("offset"));
      const limit = Number(params.get("limit"));
      return { ok: true, status: 200, json: async () => ({ runs: stored.slice(offset, offset + limit), total: TOTAL }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const row = (title: string) => screen.getByText(title).closest("article") as HTMLElement;

  it("prints the true total and reaches the oldest run", async () => {
    stubRoute();
    render(<RunHistory canDelete workspaceId="workspace-1" />);

    await screen.findByText("Corridor 24");
    expect(screen.getByText("60 stored")).toBeInTheDocument();
    expect(screen.queryByText("Corridor 25")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await screen.findByText("Corridor 49");
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await screen.findByText("Corridor 59");
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("lets a read-only member open a run and not delete one", async () => {
    stubRoute();
    const { rerender } = render(<RunHistory canDelete workspaceId="workspace-1" onLoadRun={vi.fn()} />);
    await screen.findByText("Corridor 3");
    expect(within(row("Corridor 3")).getByRole("button", { name: "Delete run" })).toBeInTheDocument();

    rerender(<RunHistory canDelete={false} workspaceId="workspace-1" onLoadRun={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Delete run" })).toBeNull();
    expect(within(row("Corridor 3")).getByRole("button", { name: "Load run" })).toBeInTheDocument();
  });

  it("reads the full run only when it is opened or pinned, and does not read the list again", async () => {
    const fetchMock = stubRoute();
    const onLoadRun = vi.fn();
    const onCompareRun = vi.fn();
    const props = { workspaceId: "workspace-1", onLoadRun, onCompareRun };
    const view = render(<RunHistory canDelete {...props} />);
    await screen.findByText("Corridor 3");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(within(row("Corridor 3")).getByRole("button", { name: "Load run" }));
    await waitFor(() =>
      expect(onLoadRun).toHaveBeenCalledWith(expect.objectContaining({ id: "run-3", summary_text: "Full" }))
    );
    view.rerender(<RunHistory canDelete {...props} currentRunId="run-3" />);
    fireEvent.click(within(row("Corridor 4")).getByRole("button", { name: "Use as baseline" }));
    await waitFor(() =>
      expect(onCompareRun).toHaveBeenCalledWith(expect.objectContaining({ id: "run-4", summary_text: "Full" }))
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("says in the row that a run could not be opened and lets the planner try again", async () => {
    stubRoute({ one: () => ({ ok: false, status: 404, json: async () => ({ error: "Run not found" }) }) });
    const onLoadRun = vi.fn();
    render(<RunHistory canDelete workspaceId="workspace-1" onLoadRun={onLoadRun} />);
    await screen.findByText("Corridor 3");

    fireEvent.click(within(row("Corridor 3")).getByRole("button", { name: "Load run" }));
    expect(await within(row("Corridor 3")).findByText("This run was not found. It may have been deleted.")).toBeInTheDocument();
    expect(onLoadRun).not.toHaveBeenCalled();
    expect(within(row("Corridor 3")).getByRole("button", { name: "Load run" })).toBeEnabled();
  });
});
