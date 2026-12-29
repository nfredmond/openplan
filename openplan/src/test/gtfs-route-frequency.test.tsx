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
    representative_date: "2026-10-05",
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
  row({ service_day: "friday", representative_date: "2026-10-09", trips_per_day: 1100 }),
  row({
    route_id: "mkt",
    direction_id: null,
    route_short_name: null,
    route_long_name: "Market shuttle",
    service_day: "saturday",
    representative_date: null,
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
  it("omits the direction column when a feed has only one direction", async () => {
    answer(ROUTES, { status: 200, body: buildRouteFrequencyTable([row({ direction_id: 0 })]) });
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    await screen.findByRole("table");
    expect(screen.queryByRole("columnheader", { name: "Direction" })).toBeNull();
  });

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
    // 1,070 is the median of two days and the trip count of neither, so the cell names it.
    expect(within(main).getByText("Median 1,070 trips")).toBeInTheDocument();
    expect(within(main).getByText("1,040 to 1,100 by day")).toBeInTheDocument();
    // No route in this feed has a row for these days, so they were never counted.
    expect(within(main).getByText("Tuesday, Wednesday, Thursday: no count")).toBeInTheDocument();
    expect(within(main).queryByText(/: no trips recorded/)).toBeNull();
    expect(within(main).getByText("Median peak headway 15 min")).toBeInTheDocument();
    expect(within(main).getByText("Busiest hour 07:00")).toBeInTheDocument();
    expect(within(main).getByText("Trips in 16 of 18 hours (median)")).toBeInTheDocument();
    // Both days have the same headway, so there is no range to show.
    expect(within(main).queryByText(/min.* by day$/)).toBeNull();
    // Saturday and Sunday have no stored row for this route.
    expect(within(main).getByText("No trips recorded")).toBeInTheDocument();
    expect(within(main).getByText("No count for this day")).toBeInTheDocument();
    expect(within(main).getByText("Direction A")).toBeInTheDocument();

    expect(within(shuttle).getByText("Not given")).toBeInTheDocument();
    expect(within(shuttle).getByText("1 trip")).toBeInTheDocument();
    expect(within(shuttle).getByText("Peak headway 60 min or more")).toBeInTheDocument();
    expect(within(shuttle).queryByText(/^0/)).toBeNull();
    // One stored day is that day's own count, not a median.
    expect(within(shuttle).queryByText(/median/i)).toBeNull();

    // The date each day was counted on, which the notes say is reported.
    expect(
      screen.getByText("Busiest date counted for each day: Monday 2026-10-05; Friday 2026-10-09; Saturday not recorded")
    ).toBeInTheDocument();

    expect(screen.getByText("Limits of these figures (1)")).toBeInTheDocument();
    expect(screen.getByText("Headways are hourly averages.")).toBeInTheDocument();
  });

  it("shows the headways a median hides", async () => {
    const days = ["monday", "tuesday", "wednesday", "thursday", "friday"];
    const table = buildRouteFrequencyTable(
      days.map((name) =>
        row({
          service_day: name,
          trips_per_day: 40,
          ...(name === "friday" ? { peak_headway_seconds: 3600, peak_headway_is_lower_bound: true } : {}),
        })
      )
    );
    answer(ROUTES, { status: 200, body: { ...table, caveats: [] } });
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    const [, main] = within(await screen.findByRole("table")).getAllByRole("row");

    expect(within(main).getByText("Median 40 trips")).toBeInTheDocument();
    expect(within(main).getByText("Median peak headway 15 min")).toBeInTheDocument();
    expect(within(main).getByText("15 to 60 min or more by day")).toBeInTheDocument();
  });

  it("wraps at words inside a panel that breaks anywhere, and keeps the route name readable", async () => {
    answer(ROUTES, { status: 200, body: { ...TABLE, caveats: [] } });
    render(
      <article className="[overflow-wrap:anywhere]">
        <GtfsRouteFrequency workspaceId={WORKSPACE_ID} feedId="feed-1" feedName="Mountain Transit" />
      </article>
    );
    await click(screen.getByRole("button", { name: "Show routes" }));
    const table = await screen.findByRole("table");

    // jsdom lays nothing out, so this pins the two rules the layout rests on.
    expect(table.closest('[class~="[overflow-wrap:normal]"]')).not.toBeNull();
    const name = within(table).getByText("Main Street").closest("div");
    expect(name).toHaveClass("min-w-[8rem]", "break-words");
    expect(table.contains(name)).toBe(true);
  });

  it("stays closed when the routes arrive after they were hidden", async () => {
    let release: (value: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve)))
    );
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    expect(screen.getByRole("status")).toHaveTextContent("Reading routes");

    await click(screen.getByRole("button", { name: "Hide routes" }));
    await act(async () => {
      release({ ok: true, status: 200, json: async () => ({ ...TABLE, caveats: [] }) } as unknown as Response);
    });

    expect(screen.getByRole("button", { name: "Show routes" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stays closed when the read fails after the routes were hidden", async () => {
    let refuse: (reason: Error) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((_, reject) => (refuse = reject)))
    );
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));

    await click(screen.getByRole("button", { name: "Hide routes" }));
    await act(async () => {
      refuse(new Error("offline"));
    });

    expect(screen.getByRole("button", { name: "Show routes" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the table asked for last, not an answer to an earlier ask", async () => {
    const releases: Array<(value: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => releases.push(resolve)))
    );
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    await click(screen.getByRole("button", { name: "Hide routes" }));
    await click(screen.getByRole("button", { name: "Show routes" }));
    expect(releases).toHaveLength(2);

    // The first ask is refused late. The second is still on its way.
    await act(async () => {
      releases[0]({ ok: false, status: 500, json: async () => ({ error: "Refused" }) } as unknown as Response);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Reading routes");

    await act(async () => {
      releases[1]({ ok: true, status: 200, json: async () => ({ ...TABLE, caveats: [] }) } as unknown as Response);
    });
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("does not show an old file refusal when the routes are opened again", async () => {
    let refuseFile: (value: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        String(input).endsWith("format=csv")
          ? new Promise<Response>((resolve) => (refuseFile = resolve))
          : Promise.resolve({ ok: true, status: 200, json: async () => ({ ...TABLE, caveats: [] }) } as unknown as Response)
      )
    );
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    await click(await screen.findByRole("button", { name: "Download (CSV)" }));
    expect(screen.getByRole("button", { name: "Preparing the file…" })).toBeDisabled();

    await click(screen.getByRole("button", { name: "Hide routes" }));
    await act(async () => {
      refuseFile({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({ error: "The route table could not be read in full" }),
      } as unknown as Response);
    });
    await click(screen.getByRole("button", { name: "Show routes" }));

    expect(await screen.findByRole("button", { name: "Download (CSV)" })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(downloadTextMock).not.toHaveBeenCalled();
  });

  it("still saves a file that was asked for before the routes were hidden", async () => {
    let sendFile: (value: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        String(input).endsWith("format=csv")
          ? new Promise<Response>((resolve) => (sendFile = resolve))
          : Promise.resolve({ ok: true, status: 200, json: async () => ({ ...TABLE, caveats: [] }) } as unknown as Response)
      )
    );
    renderRoutes();
    await click(screen.getByRole("button", { name: "Show routes" }));
    await click(await screen.findByRole("button", { name: "Download (CSV)" }));

    await click(screen.getByRole("button", { name: "Hide routes" }));
    await act(async () => {
      sendFile({
        ok: true,
        status: 200,
        headers: new Headers({ "Content-Disposition": 'attachment; filename="routes.csv"' }),
        text: async () => "Route frequency,Mountain Transit\n",
      } as unknown as Response);
    });

    await waitFor(() => expect(downloadTextMock).toHaveBeenCalledTimes(1));
    expect(downloadTextMock).toHaveBeenCalledWith("Route frequency,Mountain Transit\n", "routes.csv", "text/csv;charset=utf-8");
    expect(screen.getByRole("button", { name: "Show routes" })).toHaveAttribute("aria-expanded", "false");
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
