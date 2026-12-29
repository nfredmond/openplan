import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataHubRecordComposer } from "@/components/data-hub/data-hub-record-composer";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * THE REQUEST BODY, FIELD FOR FIELD, ACROSS A PRESENTATION CHANGE.
 *
 * `data-hub-record-composer.tsx` moved from three permanently-open tabbed forms
 * to three guided flows. Forty-two controls moved with it, and the failure mode
 * of that kind of change is silent: a field that stops being sent does not
 * throw, does not fail a type check, and does not look different on screen. The
 * record simply arrives at `/api/data-hub/records` missing a column, and nobody
 * finds out until somebody needs the citation, the checksum, or the vintage.
 *
 * So this asserts the POST BODY, not the layout. Every field of all three
 * record types, plus the four rules that are not "send what was typed":
 *
 *   1. `rowCount` / `recordsWritten` go as NUMBERS or not at all, never as the
 *      empty string a blank number input actually holds;
 *   2. `startedAt` / `completedAt` are converted to ISO on the workspace's
 *      clock, and omitted when blank;
 *   3. `relationshipType` is sent only when a project was chosen — otherwise it
 *      names a relationship to nothing;
 *   4. `thematicMetricKey` / `thematicMetricLabel` are sent only when the
 *      dataset is bound to geometry, because a metric on an unbound dataset
 *      names a column no map layer will ever read.
 *
 * WHAT IT CANNOT PROVE. Nothing visual: jsdom applies no stylesheet and has no
 * box model, so it cannot show the sheet is on screen, full-height on a phone,
 * that focus moved, or that the page behind is inert. Those are measured in a
 * real browser. It also does not check that the server accepts these names —
 * only that the browser still sends them.
 *
 * WHY EVERY QUERY IS SCOPED TO ONE SHEET. This page mounts three `<dialog>`s
 * and only one is open at a time. A real browser hides the other two — a closed
 * `<dialog>` is `display: none` — but jsdom applies no stylesheet, so all three
 * flows' controls are in the document and `getByLabelText(/connector/i)` finds
 * labels from a sheet nobody opened. Unscoped queries here would be measuring
 * a DOM no person ever sees. `sheet(id)` is the fix and it is not optional.
 */

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: refreshMock }),
}));

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const CONNECTOR_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const DATASET_ID = "44444444-4444-4444-8444-444444444444";

const fetchMock = vi.fn();

/** A zone that is neither UTC nor likely to be the machine's own, so a time read on the wrong clock shows. */
const CENTRAL: WorkspaceCalendar = { timeZone: "America/Chicago", source: "workspace_setting" };

function renderComposer(props: Partial<Parameters<typeof DataHubRecordComposer>[0]> = {}) {
  render(
    <DataHubRecordComposer
      workspaceId={WORKSPACE_ID}
      connectors={[{ id: CONNECTOR_ID, label: "Census ACS" }]}
      projects={[{ id: PROJECT_ID, label: "Downtown Mobility" }]}
      datasets={[{ id: DATASET_ID, label: "Equity indicators", connectorId: CONNECTOR_ID }]}
      calendar={CENTRAL}
      {...props}
    />
  );
}

/** The one sheet under test, so a closed sibling cannot answer a query. */
function sheet(flowId: string) {
  return within(screen.getByTestId(`guided-flow-${flowId}`));
}

let current = "";

function openSheet(buttonName: RegExp, flowId: string) {
  fireEvent.click(screen.getByRole("button", { name: buttonName }));
  current = flowId;
}

function next() {
  fireEvent.click(sheet(current).getByRole("button", { name: /^next$/i }));
}

function submit(name: RegExp) {
  fireEvent.click(sheet(current).getByRole("button", { name }));
}

function type(label: RegExp, value: string) {
  fireEvent.change(sheet(current).getByLabelText(label), { target: { value } });
}

async function sentBody(): Promise<Record<string, unknown>> {
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const call = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(call[0]).toBe("/api/data-hub/records");
  return JSON.parse(String(call[1].body)) as Record<string, unknown>;
}

describe("Data Hub composer: the request body survived the move to guided flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends every connector field, and the workspace it was rendered for", async () => {
    renderComposer();
    openSheet(/add a connector/i, "data-hub-connector");

    type(/^connector name$/i, "Census ACS 5-Year");
    type(/short key/i, "census-acs5");
    type(/^description/i, "Five-year American Community Survey tables.");
    next();

    type(/^source type$/i, "census");
    type(/publisher type/i, "federal");
    type(/connection status/i, "degraded");
    type(/update frequency/i, "annual");
    next();

    type(/endpoint or source url/i, "https://api.census.gov/data/2023/acs/acs5");
    type(/sign-in method/i, "api_key");
    type(/source manager/i, "Priya / Data Ops");
    fireEvent.click(sheet(current).getByLabelText(/watch this source for policy/i));

    submit(/add connector/i);

    expect(await sentBody()).toEqual({
      workspaceId: WORKSPACE_ID,
      recordType: "connector",
      displayName: "Census ACS 5-Year",
      key: "census-acs5",
      sourceType: "census",
      category: "federal",
      status: "degraded",
      cadence: "annual",
      authMode: "api_key",
      endpointUrl: "https://api.census.gov/data/2023/acs/acs5",
      ownerLabel: "Priya / Data Ops",
      description: "Five-year American Community Survey tables.",
      policyMonitorEnabled: true,
    });
  });

  it("sends every dataset field, with rowCount as a number and the geometry metric bound", async () => {
    renderComposer();
    openSheet(/add a dataset/i, "data-hub-dataset");

    type(/^dataset name$/i, "Equity indicators for study corridors");
    type(/source connection/i, CONNECTOR_ID);
    type(/^linked project/i, PROJECT_ID);
    type(/project use/i, "evidence");
    next();

    type(/^status$/i, "ready");
    type(/geographic level/i, "tract");
    type(/coverage summary/i, "Focus zones + comparators");
    type(/^vintage/i, "ACS 2023");
    type(/refresh frequency/i, "annual");
    type(/last refreshed/i, "2024-01-31T23:15");
    next();

    type(/map layer/i, "analysis_tracts");
    type(/map color variable/i, "pctBelowPoverty");
    type(/legend label/i, "Poverty screening");
    next();

    type(/^source url$/i, "https://api.census.gov/data/x");
    type(/license and permitted uses/i, "Public domain");
    type(/^schema version$/i, "v2026.03");
    type(/checksum/i, "sha256:abc");
    type(/row count/i, "1842");
    type(/source citation/i, "US Census Bureau, ACS 2023.");
    type(/^notes$/i, "Tract vintage is 2020.");

    submit(/add dataset/i);

    const body = await sentBody();
    expect(body).toEqual({
      workspaceId: WORKSPACE_ID,
      recordType: "dataset",
      name: "Equity indicators for study corridors",
      connectorId: CONNECTOR_ID,
      projectId: PROJECT_ID,
      relationshipType: "evidence",
      status: "ready",
      geographyScope: "tract",
      geometryAttachment: "analysis_tracts",
      thematicMetricKey: "pctBelowPoverty",
      thematicMetricLabel: "Poverty screening",
      coverageSummary: "Focus zones + comparators",
      vintageLabel: "ACS 2023",
      sourceUrl: "https://api.census.gov/data/x",
      licenseLabel: "Public domain",
      schemaVersion: "v2026.03",
      checksum: "sha256:abc",
      rowCount: 1842,
      refreshCadence: "annual",
      lastRefreshedAt: "2024-02-01T05:15:00.000Z",
      citationText: "US Census Bureau, ACS 2023.",
      notes: "Tract vintage is 2020.",
    });
    // Not the string a blank-or-typed number input actually holds.
    expect(typeof body.rowCount).toBe("number");
  });

  it("keeps an impossible last refresh on the same step for correction", () => {
    renderComposer();
    openSheet(/add a dataset/i, "data-hub-dataset");
    type(/^dataset name$/i, "Travel");
    next();
    type(/last refreshed/i, "2024-03-10T02:30");
    next();
    expectFieldProblem(/last refreshed/i, /clocks skip that time/i);
    expect(sheet(current).getByLabelText(/last refreshed/i)).toHaveValue("2024-03-10T02:30");
    type(/last refreshed/i, "2999-01-15T12:00");
    next();
    expectFieldProblem(/last refreshed/i, /past refresh time/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("omits the project relationship, the metric and the row count when they were never answered", async () => {
    renderComposer();
    openSheet(/add a dataset/i, "data-hub-dataset");

    type(/^dataset name$/i, "Unbound reference table");
    // No project, no geometry binding, no row count.
    next();
    next();
    next();

    submit(/add dataset/i);

    const body = await sentBody();
    // `undefined` values do not survive JSON.stringify — absence IS the
    // assertion, and it is the one that matters: a relationship to no project
    // and a metric on unbound geometry are both claims about nothing.
    expect(body).not.toHaveProperty("relationshipType");
    expect(body).not.toHaveProperty("projectId");
    expect(body).not.toHaveProperty("connectorId");
    expect(body).not.toHaveProperty("thematicMetricKey");
    expect(body).not.toHaveProperty("thematicMetricLabel");
    expect(body).not.toHaveProperty("rowCount");
    expect(body).not.toHaveProperty("lastRefreshedAt");
    expect(body.geometryAttachment).toBe("none");
  });

  /**
   * FOUND BY MUTATION, and the mutation that found it survived first.
   *
   * Removing the `bound ?` guard from `thematicMetricKey` changed NOTHING —
   * the key is cleared whenever the binding changes, so by the time the guard
   * runs it is already empty and the guard has no work to do. Its twin does:
   * `thematicMetricLabel` is FREE TEXT and is not cleared, so a planner who
   * binds a dataset, names the legend, then unbinds it again would have sent a
   * legend label for a dataset that draws on nothing — a caption for a layer
   * that will never render. This is the case that makes the guard load-bearing,
   * and without it that half of the guard was untested.
   */
  it("drops a legend label typed while bound, when the binding is taken away again", async () => {
    renderComposer();
    openSheet(/add a dataset/i, "data-hub-dataset");

    type(/^dataset name$/i, "Unbound again");
    next();
    next();

    type(/map layer/i, "analysis_tracts");
    type(/legend label/i, "Poverty screening");
    type(/map layer/i, "none");
    next();

    submit(/add dataset/i);

    const body = await sentBody();
    expect(body).not.toHaveProperty("thematicMetricLabel");
    expect(body.geometryAttachment).toBe("none");
  });

  it("drops a metric chosen for a binding that was then changed to nothing", async () => {
    renderComposer();
    openSheet(/add a dataset/i, "data-hub-dataset");

    type(/^dataset name$/i, "Rebound dataset");
    next();
    next();

    type(/map layer/i, "analysis_corridor");
    type(/map color variable/i, "safetyScore");
    // Changing what it draws on must not carry a metric the new layer has no
    // column for.
    type(/map layer/i, "none");
    next();

    submit(/add dataset/i);

    const body = await sentBody();
    expect(body).not.toHaveProperty("thematicMetricKey");
    expect(body.geometryAttachment).toBe("none");
  });

  it("sends every refresh-job field, with the times as ISO and the count as a number", async () => {
    renderComposer();
    openSheet(/log a refresh run/i, "data-hub-refresh-job");

    type(/^job name$/i, "Weekly ACS refresh check");
    type(/^connector$/i, CONNECTOR_ID);
    type(/^dataset$/i, DATASET_ID);
    next();

    type(/job type/i, "backfill");
    type(/job status/i, "failed");
    type(/run method/i, "scheduled");
    type(/rows written/i, "0");
    next();

    type(/started at/i, "2026-08-01T09:30");
    type(/finished at/i, "2026-08-01T10:15");
    type(/initiating user or process/i, "nightly cron");
    type(/failure details/i, "Upstream returned 503 twice.");
    // The step names the clock the two times are read on.
    expect(sheet(current).getByText(/Times use America\/Chicago\./)).toBeInTheDocument();

    submit(/add refresh job/i);

    const body = await sentBody();
    expect(body).toMatchObject({
      workspaceId: WORKSPACE_ID,
      recordType: "refreshJob",
      jobName: "Weekly ACS refresh check",
      connectorId: CONNECTOR_ID,
      datasetId: DATASET_ID,
      jobType: "backfill",
      status: "failed",
      refreshMode: "scheduled",
      triggeredByLabel: "nightly cron",
      errorSummary: "Upstream returned 503 twice.",
    });
    // Zero is a real answer and must survive: "wrote nothing" is not "unknown".
    expect(body.recordsWritten).toBe(0);
    // Read on the workspace's clock (Central, five hours behind UTC in
    // August), not the browser's: 9:30 a.m. typed is 9:30 a.m. there.
    expect(body.startedAt).toBe("2026-08-01T14:30:00.000Z");
    expect(body.completedAt).toBe("2026-08-01T15:15:00.000Z");
  });

  it("reads run times as UTC, and says so, when the workspace calendar could not be read", async () => {
    renderComposer({ calendar: null });
    openSheet(/log a refresh run/i, "data-hub-refresh-job");

    type(/^job name$/i, "Clockless");
    type(/^dataset$/i, DATASET_ID);
    next();
    next();
    type(/started at/i, "2026-08-01T09:30");
    expect(sheet(current).getByText(/Times use UTC, workspace calendar unavailable\./)).toBeInTheDocument();

    submit(/add refresh job/i);

    expect((await sentBody()).startedAt).toBe("2026-08-01T09:30:00.000Z");
  });

  it("omits the times entirely when a run is recorded after the fact", async () => {
    renderComposer();
    openSheet(/log a refresh run/i, "data-hub-refresh-job");

    type(/^job name$/i, "Recorded later");
    type(/^dataset$/i, DATASET_ID);
    next();
    next();

    submit(/add refresh job/i);

    const body = await sentBody();
    expect(body).not.toHaveProperty("startedAt");
    expect(body).not.toHaveProperty("completedAt");
    expect(body).not.toHaveProperty("recordsWritten");
  });

  it("will not walk past a missing name, and says which answer is missing", async () => {
    renderComposer();
    openSheet(/add a connector/i, "data-hub-connector");

    // Next, with nothing typed. The submit button only exists on the last step,
    // so refusing to ADVANCE is what makes the required field unskippable —
    // the browser's own `required` attribute cannot do this across steps.
    next();

    expect(fetchMock).not.toHaveBeenCalled();
    // Once, under the control it is about. An error a planner cannot see from
    // the field it concerns is the same as no error.
    expect(
      sheet("data-hub-connector").getAllByText(/give the source a name you will recognize in a list/i)
    ).toHaveLength(1);
    // Still on the first step: the name question is still on screen.
    expect(sheet("data-hub-connector").getByLabelText(/^connector name$/i)).toBeInTheDocument();
  });

  it("shows the server's own three-part refusal rather than a generic one", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({
        error: "Data Hub schema is not available yet",
        details: "The connectors table does not exist in this deployment.",
        hint: "Apply the latest Supabase migrations, then try again.",
      }),
    });

    renderComposer();
    openSheet(/add a connector/i, "data-hub-connector");
    type(/^connector name$/i, "Census ACS 5-Year");
    next();
    next();
    submit(/add connector/i);

    const alert = await sheet("data-hub-connector").findByRole("alert");
    expect(alert).toHaveTextContent("Data Hub schema is not available yet");
    expect(alert).toHaveTextContent("The connectors table does not exist in this deployment.");
    expect(alert).toHaveTextContent("Apply the latest Supabase migrations, then try again.");
  });

  /** The sentence under its own control, and nowhere else in the sheet. */
  function expectFieldProblem(label: RegExp, sentence: RegExp) {
    const control = sheet(current).getByLabelText(label);
    expect(control).toHaveAttribute("aria-invalid", "true");
    const beside = document.getElementById(String(control.getAttribute("aria-describedby")));
    expect(beside).toHaveTextContent(sentence);
    expect(sheet(current).getAllByText(sentence)).toEqual([beside]);
  }

  it("stops a dataset with free text for an address or a negative row count, beside the field", async () => {
    renderComposer();
    openSheet(/add a dataset/i, "data-hub-dataset");
    type(/^dataset name$/i, "Counts");
    next();
    next();
    next();

    type(/^source url$/i, "not a link");
    type(/row count/i, "-5");
    submit(/add dataset/i);
    expectFieldProblem(/^source url$/i, /Enter a full web address, such as https:\/\/example\.org\/data\./);
    expect(fetchMock).not.toHaveBeenCalled();
    // What was typed is still there to correct.
    expect(sheet(current).getByLabelText(/^source url$/i)).toHaveValue("not a link");

    type(/^source url$/i, "https://example.org/counts.csv");
    submit(/add dataset/i);
    expectFieldProblem(/row count/i, /Row count must be a whole number, zero or more\./);
    expect(fetchMock).not.toHaveBeenCalled();

    type(/row count/i, "5");
    submit(/add dataset/i);
    expect(await sentBody()).toMatchObject({ sourceUrl: "https://example.org/counts.csv", rowCount: 5 });
  });

  it("stops a map layer that does not fit the geographic level on its own step", async () => {
    renderComposer();
    openSheet(/add a dataset/i, "data-hub-dataset");
    type(/^dataset name$/i, "Tract table");
    next();
    // Geographic level is left at Corridor.
    next();

    type(/map layer/i, "analysis_tracts");
    type(/map color variable/i, "pctMinority");
    next();

    expectFieldProblem(/map layer/i, /Census tracts need the geographic level Tract\./);
    expect(sheet(current).queryByLabelText(/^source url$/i)).toBeNull();
  });

  it("asks what a refresh run refreshed before leaving the first step", async () => {
    renderComposer();
    openSheet(/log a refresh run/i, "data-hub-refresh-job");
    type(/^job name$/i, "Weekly check");
    next();

    expectFieldProblem(/^connector$/i, /Choose a connector or a dataset\./);
    // Still on the step that holds both lists.
    expect(sheet(current).queryByLabelText(/job status/i)).toBeNull();

    type(/^dataset$/i, DATASET_ID);
    next();
    expect(sheet(current).getByLabelText(/job status/i)).toBeInTheDocument();
  });

  it("says to add a connector or dataset first when the workspace has neither", async () => {
    renderComposer({ connectors: [], datasets: [] });
    openSheet(/log a refresh run/i, "data-hub-refresh-job");
    type(/^job name$/i, "Weekly check");
    next();

    expectFieldProblem(/^connector$/i, /Add a connector or a dataset first, then log the run\./);
  });

  it.each([
    [{ connectors: null, datasets: null }, /The connector and dataset lists could not be read\. Reload the page and try again\./],
    [{ connectors: null, datasets: [] }, /The connector list could not be read\. Reload the page and try again\./],
    [{ connectors: [], datasets: null }, /The dataset list could not be read\. Reload the page and try again\./],
  ])("does not call an unread list an empty workspace (%#)", async (lists, sentence) => {
    renderComposer(lists);
    openSheet(/log a refresh run/i, "data-hub-refresh-job");
    type(/^job name$/i, "Weekly check");
    next();

    expectFieldProblem(/^connector$/i, sentence);
    expect(sheet(current).queryByText(/Add a connector or a dataset first/)).toBeNull();
  });

  it("still asks for a choice when one list could not be read and the other has something", async () => {
    renderComposer({ connectors: null });
    openSheet(/log a refresh run/i, "data-hub-refresh-job");
    type(/^job name$/i, "Weekly check");
    next();

    expectFieldProblem(/^connector$/i, /Choose a connector or a dataset\./);
  });

  it("refuses a run that finished before it started, and sends it once the times are in order", async () => {
    renderComposer();
    openSheet(/log a refresh run/i, "data-hub-refresh-job");
    type(/^job name$/i, "Backwards");
    type(/^connector$/i, CONNECTOR_ID);
    next();
    type(/rows written/i, "-1");
    next();
    expectFieldProblem(/rows written/i, /Rows written must be a whole number, zero or more\./);
    type(/rows written/i, "12");
    next();

    type(/started at/i, "2026-12-20T10:00");
    type(/finished at/i, "2026-12-10T10:00");
    submit(/add refresh job/i);
    expectFieldProblem(/finished at/i, /Finish time must be the same as or after the start time\./);
    expect(fetchMock).not.toHaveBeenCalled();

    type(/finished at/i, "2026-12-20T10:00");
    submit(/add refresh job/i);
    expect(await sentBody()).toMatchObject({
      startedAt: "2026-12-20T16:00:00.000Z",
      completedAt: "2026-12-20T16:00:00.000Z",
      recordsWritten: 12,
    });
  });
});
