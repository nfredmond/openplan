import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const downloadTextMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/export/download", () => ({ downloadText: downloadTextMock }));

import { GtfsRouteFrequency } from "@/components/data-hub/gtfs-route-frequency";
import { buildRouteFrequencyTable, type RouteServiceDayRow } from "@/lib/gtfs/route-frequency-table";

/** The routes of a feed on the Data Hub: opened, read, shown, downloaded, and refused honestly. */

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const ROUTES = `/api/gtfs/feeds/feed-1/routes?workspaceId=${WORKSPACE_ID}`;

function row(overrides: Partial<RouteServiceDayRow>): RouteServiceDayRow {
  return {
    route_id: "r10",
    direction_id: 0,
    route_short_name: "10",
    route_long_name: "Main Street",
    service_day: "monday",
    trips_per_day: 1040,
    peak_headway_seconds: 900,
    peak_headway_is_lower_bound: false,
    peak_window_start_seconds: 7 * 3600,
    served_hours: 16,
    span_hours: 18,
    stops_served: 30,
    ...overrides,
  };
}

const TABLE = buildRouteFrequencyTable([
  row({}),
  row({ service_day: "friday", trips_per_day: 1100 }),
  row({
    route_id: "mkt",
    direction_id: null,
    route_short_name: null,
    route_long_name: "Market shuttle",
    service_day: "saturday",
    trips_per_day: 1,
    peak_headway_seconds: 3600,
    peak_headway_is_lower_bound: true,
  }),
]);

type Answer = { status: number; body?: unknown; text?: string; headers?: Record<string, string> };
let answers: Record<string, Answer[]> = {};
let requested: string[] = [];

function answer(url: string, ...queue: Answer[]): void {
  answers[url] = queue;
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
}

function renderRoutes() {
  render(<GtfsRouteFrequency workspaceId={WORKSPACE_ID} feedId="feed-1" feedName="Mountain Transit" />);
}

beforeEach(() => {
  answers = {};
  requested = [];
  downloadTextMock.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      const queue = answers[url];
      if (!queue || queue.length === 0) throw new Error(`No answer for ${url}`);
      const next = queue.length > 1 ? queue.shift()! : queue[0];
      return {
        ok: next.status >= 200 && next.status < 300,
        status: next.status,
        headers: new Headers(next.headers ?? {}),
        json: async () => next.body,
        text: async () => next.text ?? "",
      } as unknown as Response;
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GtfsRouteFrequency", () => {
  it("reads nothing until it is opened", () => {
    renderRoutes();

    expect(requested).toEqual([]);
    expect(screen.getByRole("button", { name: "Show routes" })).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the table for the feed it was given", async () => {
    answer(ROUTES, { status: 200, body: { ...TABLE, caveats: ["Headways are hourly averages."] } });
    renderRoutes();

    await click(screen.getByRole("button", { name: "Show routes" }));
    const table = await screen.findByRole("table", { name: "Route frequency, Mountain Transit" });

    expect(requested).toEqual([ROUTES]);
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Route",
      "Direction",
      "Weekday",
      "Saturday",
      "Sunday",
      "Most stops in a day",
    ]);

    const [, main, shuttle] = within(table).getAllByRole("row");
    expect(within(main).getByText("Main Street")).toBeInTheDocument();
    expect(within(main).getByText("1,070 trips")).toBeInTheDocument();
    expect(within(main).getByText("1,040 to 1,100 by day")).toBeInTheDocument();
    expect(within(main).getByText("Tuesday, Wednesday, Thursday: no service or not derived")).toBeInTheDocument();
    expect(within(main).getByText("Peak headway 15 min")).toBeInTheDocument();
    expect(within(main).getByText("Busiest hour 07:00")).toBeInTheDocument();
    expect(within(main).getByText("Trips in 16 of 18 hours")).toBeInTheDocument();
    // Saturday and Sunday have no stored row for this route.
    expect(within(main).getAllByText("No service or not derived")).toHaveLength(2);

    expect(within(shuttle).getByText("Not given")).toBeInTheDocument();
    expect(within(shuttle).getByText("1 trip")).toBeInTheDocument();
    expect(within(shuttle).getByText("Peak headway 60 min or more")).toBeInTheDocument();
    expect(within(shuttle).queryByText(/^0/)).toBeNull();

    expect(screen.getByText("Limits of these figures (1)")).toBeInTheDocument();
    expect(screen.getByText("Headways are hourly averages.")).toBeInTheDocument();
  });

  it("says it is reading, then says what failed and offers another try", async () => {
    let release: (value: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve)))
    );
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    expect(screen.getByRole("status")).toHaveTextContent("Reading routes");

    await act(async () => {
      release({
        ok: false,
        status: 500,
        json: async () => ({ error: "The route table could not be read in full", hint: "Try again." }),
      } as unknown as Response);
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The route table could not be read in full");
    expect(alert).toHaveTextContent("Try again.");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download (CSV)" })).toBeNull();
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("reads again when asked to try again", async () => {
    answer(ROUTES, { status: 500, body: { error: "The route table could not be read in full" } }, { status: 200, body: { ...TABLE, caveats: [] } });
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));

    await click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(requested).toEqual([ROUTES, ROUTES]);
  });

  it("says a version has no routes rather than drawing an empty table", async () => {
    answer(ROUTES, { status: 200, body: { groups: TABLE.groups, lines: [], caveats: [] } });
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));

    expect(await screen.findByText("No routes are stored for the version in use.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("saves the file the route sends, under the name the route gave it", async () => {
    answer(ROUTES, { status: 200, body: { ...TABLE, caveats: [] } });
    answer(`${ROUTES}&format=csv`, {
      status: 200,
      text: "Route frequency,Mountain Transit\n",
      headers: { "Content-Disposition": 'attachment; filename="openplan-mountain-transit-route-frequency-2026-12-24.csv"' },
    });
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));

    await click(await screen.findByRole("button", { name: "Download (CSV)" }));

    await waitFor(() => expect(downloadTextMock).toHaveBeenCalledTimes(1));
    expect(downloadTextMock).toHaveBeenCalledWith(
      "Route frequency,Mountain Transit\n",
      "openplan-mountain-transit-route-frequency-2026-12-24.csv",
      "text/csv;charset=utf-8"
    );
  });

  it("saves nothing when the file is refused, and says why", async () => {
    answer(ROUTES, { status: 200, body: { ...TABLE, caveats: [] } });
    answer(`${ROUTES}&format=csv`, {
      status: 500,
      body: { error: "The route table could not be read in full", hint: "Nothing is shown or downloaded. Try again." },
    });
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));

    await click(await screen.findByRole("button", { name: "Download (CSV)" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The route table could not be read in full");
    expect(alert).toHaveTextContent("Nothing is shown or downloaded. Try again.");
    expect(downloadTextMock).not.toHaveBeenCalled();
    // The table already read stays on screen.
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download (CSV)" })).toBeEnabled();
  });

  it("closes again", async () => {
    answer(ROUTES, { status: 200, body: { ...TABLE, caveats: [] } });
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    await screen.findByRole("table");

    await click(screen.getByRole("button", { name: "Hide routes" }));

    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Show routes" })).toHaveAttribute("aria-expanded", "false");
  });
});
