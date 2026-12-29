import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AerialOrthoLayerProvider,
  readStoredAerialOrthoSelection,
  useAerialOrthoLayers,
} from "@/components/cartographic/aerial-ortho-layer-context";
import { AerialOrthoLayersPanel } from "@/components/cartographic/aerial-ortho-layers-panel";
import { useAerialOrthoMapBinding } from "@/components/cartographic/use-aerial-ortho-map-binding";
import type { AerialOrthoCatalog } from "@/lib/aerial/ortho-map-layers";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const CUSTODY_ID = "44444444-4444-4444-8444-444444444444";
const ORIGINAL_FETCH = global.fetch;

function catalog(): AerialOrthoCatalog {
  return {
    state: "verified",
    layers: [
      {
        custodyId: CUSTODY_ID,
        missionId: "33333333-3333-4333-8333-333333333333",
        projectId: null,
        missionTitle: "River crossing survey",
        projectName: "Bridge access study",
        collectedAt: "2026-08-22T10:00:00Z",
        heldAt: "2026-08-23T12:00:00Z",
        checksumSha256: "a".repeat(64),
        byteSize: 4096,
        bounds: [7.1, 45.1, 7.2, 45.2],
        nativeCrs: "EPSG:32632",
        pixelSizeM: 0.04,
      },
    ],
    notes: ["Orientation preview only."],
  };
}

function mockCatalog(payload: AerialOrthoCatalog = catalog()) {
  global.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => payload,
  })) as unknown as typeof fetch;
}

function FailureControl() {
  const { setLayerFailure } = useAerialOrthoLayers();
  return (
    <button type="button" onClick={() => setLayerFailure(CUSTODY_ID, "signed link expired") }>
      Report failure
    </button>
  );
}

function FocusProbe() {
  const { focusRequest } = useAerialOrthoLayers();
  return <output data-testid="aerial-focus-request">{focusRequest?.custodyId ?? "none"}</output>;
}

/** The public portal preview draws a map inside the signed-in shell, without workspace imagery. */
function MapWithoutPrivateImagery() {
  useAerialOrthoMapBinding({ mapRef: { current: null }, ready: false, enabled: false, resolveAnchorLayerId: () => undefined });
  return null;
}

describe("aerial orthophoto layer selection", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockCatalog();
  });

  afterEach(() => {
    global.fetch = ORIGINAL_FETCH;
  });

  it("reads the catalog only once something on the page shows aerial imagery", async () => {
    const OTHER_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
    // Two readers, as a map and its layers panel are on one page.
    const shell = (workspaceId: string, page: "records" | "map without private imagery" | "imagery") => (
      <AerialOrthoLayerProvider key={workspaceId} workspaceId={workspaceId}>
        {page === "map without private imagery" ? <MapWithoutPrivateImagery /> : null}
        {page === "imagery" ? <><AerialOrthoLayersPanel compact /><FocusProbe /></> : null}
      </AerialOrthoLayerProvider>
    );

    const { rerender } = render(shell(WORKSPACE_ID, "records"));
    rerender(shell(WORKSPACE_ID, "map without private imagery"));
    expect(global.fetch).not.toHaveBeenCalled();

    rerender(shell(WORKSPACE_ID, "imagery"));
    await screen.findByRole("checkbox", { name: /River crossing survey/ });
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Leaving the page and coming back reuses the answer.
    rerender(shell(WORKSPACE_ID, "records"));
    rerender(shell(WORKSPACE_ID, "imagery"));
    expect(screen.getByRole("checkbox", { name: /River crossing survey/ })).toBeVisible();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    rerender(shell(OTHER_WORKSPACE_ID, "records"));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    rerender(shell(OTHER_WORKSPACE_ID, "imagery"));
    await screen.findByRole("checkbox", { name: /River crossing survey/ });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["verified", catalog()],
    ["absent", { state: "absent", layers: [], notes: [] } satisfies AerialOrthoCatalog],
  ])("does not say there is no imagery before the catalog answers (%s)", async (state, payload) => {
    let answer = () => {};
    global.fetch = vi.fn(
      () => new Promise((resolve) => { answer = () => resolve({ ok: true, json: async () => payload }); }),
    ) as unknown as typeof fetch;
    render(
      <AerialOrthoLayerProvider workspaceId={WORKSPACE_ID}>
        <AerialOrthoLayersPanel compact />
      </AerialOrthoLayerProvider>,
    );

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Loading aerial imagery");
    expect(screen.queryByText(/No finished imagery to show on the map yet/)).not.toBeInTheDocument();
    expect(screen.queryByText("None ready")).not.toBeInTheDocument();

    answer();
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    if (state === "verified") {
      expect(screen.getByRole("checkbox", { name: /River crossing survey/ })).toBeVisible();
    } else {
      expect(screen.getByText(/No finished imagery to show on the map yet/)).toBeVisible();
      expect(screen.getByText("None ready")).toBeVisible();
    }
  });

  it("gives the empty Aerial dock a heading, spacing and no link to itself", async () => {
    mockCatalog({ state: "absent", layers: [], notes: [] });
    render(
      <AerialOrthoLayerProvider workspaceId={WORKSPACE_ID}>
        <AerialOrthoLayersPanel />
      </AerialOrthoLayerProvider>,
    );
    expect(screen.getByRole("heading", { name: "Aerial imagery" })).toBeVisible();
    expect(await screen.findByText("No finished imagery to show on the map yet.")).toHaveClass("px-3.5", "pb-3");
    expect(screen.queryByRole("link", { name: "Open Aerial" })).toBeNull();
  });

  it("does not wait for a catalog when there is no workspace", () => {
    render(
      <AerialOrthoLayerProvider workspaceId={null}>
        <AerialOrthoLayersPanel compact />
      </AerialOrthoLayerProvider>,
    );
    expect(screen.getByText("None ready")).toBeVisible();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("starts every new preview off and saves only the planner's explicit choice", async () => {
    render(
      <AerialOrthoLayerProvider workspaceId={WORKSPACE_ID}>
        <AerialOrthoLayersPanel compact />
        <FocusProbe />
      </AerialOrthoLayerProvider>,
    );

    const checkbox = await screen.findByRole("checkbox", { name: /River crossing survey/ });
    expect(checkbox).not.toBeChecked();
    expect(readStoredAerialOrthoSelection(WORKSPACE_ID)).toEqual({});

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(readStoredAerialOrthoSelection(WORKSPACE_ID)).toEqual({ [CUSTODY_ID]: true });
    fireEvent.click(screen.getByText("Storage and placement"));
    expect(screen.getByText(/SHA-256 aaaaaaaaaaaa/)).toBeInTheDocument();
    expect(screen.getByText("Collected 2026-08-22")).toBeInTheDocument();
    expect(screen.getByText("Ground sample distance 0.04 m")).toBeInTheDocument();
    expect(screen.getByText("Native CRS EPSG:32632")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom to preview" }));
    expect(checkbox).toBeChecked();
    expect(screen.getByTestId("aerial-focus-request")).toHaveTextContent(CUSTODY_ID);
  });

  it("clears a saved selection when the verified artifact leaves the catalog", async () => {
    window.localStorage.setItem(
      `openplan.cartographic.aerialOrthos.${WORKSPACE_ID}`,
      JSON.stringify({ [CUSTODY_ID]: true }),
    );
    mockCatalog({ state: "absent", layers: [], notes: ["No preview."] });

    render(
      <AerialOrthoLayerProvider workspaceId={WORKSPACE_ID}>
        <AerialOrthoLayersPanel compact />
      </AerialOrthoLayerProvider>,
    );

    await screen.findByText(/No finished imagery to show on the map yet/);
    await waitFor(() => expect(readStoredAerialOrthoSelection(WORKSPACE_ID)).toEqual({}));
  });

  it("shows a failed catalog read as unreadable instead of no imagery", async () => {
    global.fetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({
        state: "unreadable",
        layers: [],
        notes: ["This is not a finding that no imagery exists."],
      }),
    })) as unknown as typeof fetch;

    render(
      <AerialOrthoLayerProvider workspaceId={WORKSPACE_ID}>
        <AerialOrthoLayersPanel compact />
      </AerialOrthoLayerProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/not a finding that no imagery exists/);
  });

  it("discloses a selected preview that cannot be resolved", async () => {
    render(
      <AerialOrthoLayerProvider workspaceId={WORKSPACE_ID}>
        <AerialOrthoLayersPanel compact />
        <FailureControl />
      </AerialOrthoLayerProvider>,
    );

    await screen.findByRole("checkbox", { name: /River crossing survey/ });
    fireEvent.click(screen.getByRole("button", { name: "Report failure" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Could not load this preview: signed link expired/);
  });
});
